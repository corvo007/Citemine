import { readFileSync, existsSync } from "node:fs";
import { runWithLogContext, log } from "@/Lib/Logger";
import pMap from "p-map";
import { chatWithTools, type ToolSpec } from "@/Providers/LLM";
import { createLibrary, listLibraries } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import {
  updateQueryStatus,
  updateQueryAnswer,
  setQueryError,
  finalizeQueryAbort,
} from "@/Services/Query/QueryRepository";
import { COORDINATOR_TOOLS, executeTool, clearSearchLibraryCache } from "./Tools";
import { getLibraryWorkCount } from "@/Services/Library/PaperRepository";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { runResearchAgent } from "./ResearchAgent";
import { runEvaluator } from "./Evaluator";
import { runWriter } from "./Writer";
import { buildCoordinatorPrompt } from "./Prompts";
import {
  deepResearchConfigSchema,
  decompositionResultSchema,
  researchTaskSchema,
  coordinatorTodoOutputSchema,
  type DeepResearchConfig,
  type ResearchStatus,
  type ResearchTask,
  type EvaluationResult,
} from "@/Types/DeepResearch";
import { TodoState } from "./TodoState";
import { InternalError } from "@/Lib/ApiError";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { QueryFilters } from "@/Types/Query";
import { jsonrepair } from "jsonrepair";
import { CandidateCache } from "./CandidateCache";
import { UserInteractionRegistry } from "./UserInteraction";
import { createDrEventEmitter, type DrEventEmitter } from "./DrEventRepository";
import type { LlmProvider } from "@/Types/Settings";
import type { AskUserResponse } from "@/Types/DeepResearch";
import { readPaperChunks, batchGetPaperMetadata } from "@/Services/Library/PaperRepository";
import type { RetrieveResult } from "@/Types/Library";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { isTracingEnabled, createTracer, nullTracer, writeTraceFiles, PID } from "@/Lib/Pipeline/Tracer";

/** Collect evidence chunks for papers the Evaluator identified — pre-populate Writer's evidence registry. */
function collectEvaluatorEvidence(evaluation: EvaluationResult, libraryId: string): RetrieveResult[] {
  const paperIds = new Set<string>();
  // keyPaperIds from evaluator todo outputs (all papers deemed important)
  if (evaluation.keyPaperIds != null) {
    for (const pid of evaluation.keyPaperIds) paperIds.add(pid);
  }
  // corroboratingPaperIds from CoVe verification
  if (evaluation.verifiedClaims != null) {
    for (const vc of evaluation.verifiedClaims) {
      for (const pid of vc.corroboratingPaperIds) paperIds.add(pid);
    }
  }
  if (paperIds.size === 0) return [];

  const ids = [...paperIds];
  const chunks = readPaperChunks(ids, 50); // top chunks from evaluator-identified papers
  if (chunks.length === 0) return [];

  const metaMap = batchGetPaperMetadata(ids, [libraryId]);
  return chunks.map((c, i) => {
    const meta = metaMap.get(c.workId);
    return {
      objectId: c.objectId,
      paperId: c.workId ?? "",
      chunkIndex: i,
      content: c.content,
      score: 0.9, // high score — evaluator-verified
      paperTitle: meta?.title ?? c.workTitle ?? "Untitled",
      authors: meta?.authors ?? [],
      journal: meta?.journal ?? c.workJournal ?? "Unknown",
      year: meta?.year ?? c.workYear ?? 0,
      doi: meta?.doi ?? c.workDoi ?? null,
      impactFactor: meta?.impactFactor ?? null,
      quartile: meta?.quartile ?? null,
      chunkType: (c.objectType ?? "text") as "text" | "table" | "figure_caption" | "abstract",
      pageNumber: c.pageNum,
      fullTextAvailable: true,
    };
  });
}

function loadDrConfig(): DeepResearchConfig {
  const path = "presets/deep_research.json";
  if (!existsSync(path)) throw new InternalError("Missing presets/deep_research.json — required for Deep Research");
  return deepResearchConfigSchema.parse(JSON.parse(readFileSync(path, "utf-8")));
}

export async function deepResearchExecute(
  queryId: string,
  question: string,
  filters: QueryFilters | undefined,
  write: SseWriter,
  signal?: AbortSignal,
): Promise<void> {
  return runWithLogContext({ queryId, mode: "deep_research" }, async () => {
    const settings = getSettings();
    const drLlm = settings.llm.deepResearch;
    const summarizer = settings.llm.summarizer;
    const drConfig = loadDrConfig();

    updateQueryStatus(queryId, "searching");

    const candidateCache = new CandidateCache();
    const userInteraction = new UserInteractionRegistry();
    const emitDrEvent = createDrEventEmitter(queryId, write);
    const progress = createProgressReporter({ sseWriter: write, sseLevel: "paper" });
    const tracer = isTracingEnabled() ? createTracer(queryId) : nullTracer;
    registerUserInteraction(queryId, userInteraction);

    try {
      // ① Create research library
      const libraryId = `dr-${queryId}`;
      createLibrary(libraryId, `DR: ${question.slice(0, 50)}`, question);
      emitDrEvent("dr_library_created", { libraryId, displayName: `DR: ${question.slice(0, 50)}` });

      const allLibraryIds = listLibraries().map((l) => l.id);

      // ② Coordinator: warm-up + decompose
      const tasks = await runCoordinator(
        question,
        libraryId,
        drLlm.coordinator,
        write,
        signal,
        drConfig,
        allLibraryIds,
        candidateCache,
        userInteraction,
        summarizer,
        emitDrEvent,
        filters,
        queryId,
        tracer,
      );
      emitDrEvent("dr_decomposed", { subQuestions: tasks.map((t) => t.subQuestion) });

      // ② Checkpoint: let user review decomposition before committing resources
      const decompositionReview = await askUserCheckpoint(userInteraction, emitDrEvent, signal, {
        header: "Research Plan",
        question: `I'll investigate these ${tasks.length} sub-questions:\n${tasks.map((t, i) => `${i + 1}. ${t.subQuestion}`).join("\n")}\n\nWould you like to adjust?`,
        options: ["Proceed as planned", "I'll modify the plan"],
        timeoutMs: 60_000,
        defaultResponse: { selectedOptions: ["Proceed as planned"], freeText: "" },
      });
      // If user provided modifications, try to incorporate them
      if (decompositionReview.freeText != null && decompositionReview.freeText.length > 10) {
        log.info({ module: "DR" }, `User modified decomposition: ${decompositionReview.freeText.slice(0, 200)}`);
        // Re-decompose with user feedback
        const userGuidedTasks = await redecompose(
          question + `\n\nUser feedback on research plan: ${decompositionReview.freeText}`,
          [],
          { sufficient: false, coverage: {}, gaps: [], conflicts: [], overallAssessment: "" },
          drLlm.coordinator,
        );
        if (userGuidedTasks.length > 0) {
          tasks.length = 0;
          tasks.push(...userGuidedTasks);
          emitDrEvent("dr_decomposed", { subQuestions: tasks.map((t) => t.subQuestion) });
        }
      }

      let allStatuses: ResearchStatus[] = [];

      for (let round = 0; round < drConfig.maxRounds; round++) {
        if (signal?.aborted === true) {
          const err = new Error("Deep Research aborted");
          err.name = "AbortError";
          throw err;
        }

        // ③ Research Agents: parallel
        tracer.event("dr_round", { pid: PID.DR_AGENTS, attrs: { round: round + 1, taskCount: tasks.length } });
        emitDrEvent("dr_role_handoff", { from: "coordinator", to: "researcher", round: round + 1 });
        emitDrEvent("dr_progress", { round: round + 1, agents: tasks.length, phase: "researching" });

        const roundStatuses = await pMap(
          tasks,
          async (task, i) => {
            try {
              return await runResearchAgent(
                task,
                drLlm.researcher,
                {
                  libraryId,
                  queryId,
                  agentId: `agent-r${round + 1}-${i + 1}`,
                  write,
                  progress,
                  signal,
                  candidateCache,
                  userInteraction,
                  summarizer,
                  emitDrEvent,
                  userFilters: filters,
                  tracer,
                },
                drConfig,
              );
            } catch (err) {
              // Only propagate if user actually cancelled ��� internal timeouts should degrade gracefully
              if (signal?.aborted === true) throw err;
              log.warn(
                { module: "DR" },
                `Agent r${round + 1}-${i + 1} failed: ${err instanceof Error ? err.message : String(err)}`,
              );
              return {
                subQuestion: task.subQuestion,
                papersIngested: 0,
                confidence: "low" as const,
                summary: `Agent failed: ${err instanceof Error ? err.message : "unknown error"}`,
                openQuestions: [task.subQuestion],
                keyPaperIds: [],
              };
            }
          },
          { concurrency: drConfig.maxParallelAgents, stopOnError: false },
        );
        allStatuses = [...allStatuses, ...roundStatuses];

        // ④ Evaluator
        emitDrEvent("dr_role_handoff", { from: "researcher", to: "evaluator", round: round + 1 });
        const evaluation = await runEvaluator(
          question,
          allStatuses,
          drLlm.evaluator,
          {
            libraryId,
            queryId,
            agentId: "evaluator",
            write,
            progress,
            signal,
            candidateCache,
            summarizer,
            emitDrEvent,
            userFilters: filters,
            tracer,
          },
          drConfig,
        );

        if (evaluation.sufficient || round === drConfig.maxRounds - 1) {
          // ⑤ Writer — pre-populate with Evaluator's verified evidence
          const prefilledEvidence = collectEvaluatorEvidence(evaluation, libraryId);
          const fullAnswer = await runWriter(
            question,
            evaluation,
            drLlm.writer,
            {
              libraryId,
              queryId,
              agentId: "writer",
              write,
              progress,
              signal,
              candidateCache,
              summarizer,
              emitDrEvent,
              userFilters: filters,
              tracer,
            },
            drConfig,
            signal,
            prefilledEvidence,
          );

          updateQueryAnswer(queryId, fullAnswer);
          updateQueryStatus(queryId, "done");
          return;
        }

        // ⑤b Checkpoint: let user decide whether to research gaps or proceed to writing
        const gapSummary = evaluation.gaps.map((g) => g.subQuestion).join("; ");
        const gapReview = await askUserCheckpoint(userInteraction, emitDrEvent, signal, {
          header: "Evidence Gaps Found",
          question: `Evaluator found ${evaluation.gaps.length} gap(s): ${gapSummary}\n\nShould I research these gaps or write with current evidence?`,
          options: ["Research the gaps", "Write with current evidence"],
          timeoutMs: 60_000,
          defaultResponse: { selectedOptions: ["Research the gaps"], freeText: "" },
        });
        if (gapReview.selectedOptions.includes("Write with current evidence")) {
          // User wants to skip gap research — proceed to writer
          evaluation.sufficient = true;
          const prefilledEvidence2 = collectEvaluatorEvidence(evaluation, libraryId);
          const fullAnswer = await runWriter(
            question,
            evaluation,
            drLlm.writer,
            {
              libraryId,
              queryId,
              agentId: "writer",
              write,
              progress,
              signal,
              candidateCache,
              summarizer,
              emitDrEvent,
              userFilters: filters,
              tracer,
            },
            drConfig,
            signal,
            prefilledEvidence2,
          );
          updateQueryAnswer(queryId, fullAnswer);
          updateQueryStatus(queryId, "done");
          return;
        }

        // ⑥ Re-decompose gaps + unverified claims
        emitDrEvent("dr_progress", { round: round + 1, phase: "re_decomposing", gaps: evaluation.gaps.length });
        tasks.length = 0;
        const gapTasks = await redecompose(question, allStatuses, evaluation, drLlm.coordinator);
        // Extended CoVe: add tasks for unverified claims (if any)
        const unverifiedTasks = (evaluation.unverifiedClaims ?? []).map((uc) =>
          researchTaskSchema.parse({
            subQuestion: `Verify: ${uc.claim}`,
            searchQueries: [uc.verificationQuery ?? uc.claim],
          }),
        );
        tasks.push(...gapTasks, ...unverifiedTasks);
      }
    } catch (err) {
      if (err instanceof Error && (err.name === "AbortError" || (signal != null && signal.aborted))) {
        finalizeQueryAbort(queryId);
        return; // don't re-throw — SSE handler will close cleanly
      }
      setQueryError(queryId, (err as Error).message);
      throw err;
    } finally {
      writeTraceFiles(queryId, tracer);
      userInteraction.clear();
      unregisterUserInteraction(queryId);
      clearSearchLibraryCache();
    }
  }); // runWithLogContext
}

/** Expose the UserInteractionRegistry so the Route can submit responses. */
const activeRegistries = new Map<string, UserInteractionRegistry>();

export function registerUserInteraction(queryId: string, registry: UserInteractionRegistry): void {
  activeRegistries.set(queryId, registry);
}

export function getUserInteraction(queryId: string): UserInteractionRegistry | undefined {
  return activeRegistries.get(queryId);
}

export function unregisterUserInteraction(queryId: string): void {
  activeRegistries.delete(queryId);
}

// ── Coordinator ─────────────────────────────────────────────

async function runCoordinator(
  question: string,
  libraryId: string,
  config: LlmProvider,
  write: SseWriter,
  signal: AbortSignal | undefined,
  drConfig: DeepResearchConfig,
  allLibraryIds: string[],
  candidateCache: CandidateCache,
  userInteraction: UserInteractionRegistry,
  summarizer: LlmProvider,
  emitDrEvent: DrEventEmitter,
  userFilters: QueryFilters | undefined,
  queryId: string,
  drTracer?: Tracer,
): Promise<ResearchTask[]> {
  emitDrEvent("dr_progress", { phase: "coordinator_warmup" });

  const todoState = new TodoState();
  const ctx: ToolContext = {
    libraryId,
    queryId,
    agentId: "coordinator",
    write,
    progress: createProgressReporter({ sseWriter: write, sseLevel: "paper" }),
    signal,
    allLibraryIds,
    candidateCache,
    userInteraction,
    summarizer,
    emitDrEvent,
    userFilters,
    todoState,
    tracer: drTracer,
  };

  // Check if existing libraries have papers to seed from
  const totalPapersAcrossLibraries = allLibraryIds.reduce((sum, id) => sum + getLibraryWorkCount(id), 0);
  const hasExistingPapers = totalPapersAcrossLibraries > 0;

  const warmupInstructions = hasExistingPapers
    ? [
        `# Phase 1: Landscape Scouting + Seeding`,
        `You have ${totalPapersAcrossLibraries} papers across existing libraries.`,
        `1. Use search_online ONCE with 2-3 broad queries to scout the literature landscape`,
        `2. Use search_library to find relevant papers in existing libraries`,
        `3. Use add_to_library to seed high-quality papers into the research library`,
        `Do NOT call ingest_papers. Do NOT call search_library more than twice.`,
      ]
    : [
        `# Phase 1: Landscape Scouting`,
        `No existing papers in any library.`,
        `1. Use search_online ONCE with 2-3 broad queries to scout what papers exist`,
        `2. Review the candidates — use this to inform your decomposition`,
        `Do NOT call search_library (empty library). Do NOT call ingest_papers.`,
      ];

  const result = await runAgentLoop({
    systemPrompt: buildCoordinatorPrompt(),
    userMessage: [
      `# Research Question\n${question}\n`,
      ...warmupInstructions,
      ``,
      `# Phase 2: Decompose`,
      `Create a todo plan with one item per sub-question. For each item, call manage_todo(check) with structured output containing: subQuestion, searchQueries, preferredDatabases (optional), coverageDimensions (optional).`,
    ].join("\n"),
    tools: COORDINATOR_TOOLS,
    config,
    ctx,
    maxSteps: hasExistingPapers ? drConfig.maxCoordinatorSteps : 8,
    terminalTools: [],
    executeTool,
  });

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: ctx.agentId, stats: result.stats });

  // Primary path: extract tasks from todo completedOutputs
  if (result.todoState != null) {
    const tasks = extractCoordinatorTasks(result.todoState);
    if (tasks.length > 0) return tasks;
  }

  // Fallback: parse decomposition from final text (strip markdown fences if present)
  if (result.lastResponse?.text != null && result.lastResponse.text.length > 0) {
    const raw = stripMarkdownFences(result.lastResponse.text);
    try {
      const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(raw)));
      if (parsed.success) return parsed.data.subQuestions;
    } catch {
      /* JSON parse failure, fall through */
    }
  }

  log.warn({ module: "Coordinator" }, "Decomposition parse failed, using single sub-question");
  return [researchTaskSchema.parse({ subQuestion: question, searchQueries: [question] })];
}

/** Extract ResearchTask[] from Coordinator's todo completedOutputs. */
function extractCoordinatorTasks(todoState: TodoState): ResearchTask[] {
  const tasks: ResearchTask[] = [];
  for (const item of todoState.completedOutputs()) {
    if (item.status !== "done" || item.output == null) continue;
    const parsed = coordinatorTodoOutputSchema.safeParse(item.output);
    if (parsed.success) {
      tasks.push(
        researchTaskSchema.parse({
          subQuestion: parsed.data.subQuestion,
          searchQueries: parsed.data.searchQueries,
          preferredDatabases: parsed.data.preferredDatabases,
        }),
      );
    } else {
      log.warn(
        { module: "Coordinator" },
        `Failed to parse todo output for item "${item.id}": ${parsed.error.message.slice(0, 100)}`,
      );
    }
  }
  return tasks;
}

// ── Re-decompose ────────────────────────────────────────────

/** Tool spec for structured decomposition output via tool calling. */
const SUBMIT_DECOMPOSITION_TOOL: ToolSpec = {
  name: "submit_decomposition",
  description: "Submit your decomposition of the research gaps into new sub-questions with search strategies.",
  parameters: decompositionResultSchema.toJSONSchema() as Record<string, unknown>,
};

async function redecompose(
  question: string,
  existingStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  config: LlmProvider,
): Promise<ResearchTask[]> {
  const prompt = [
    `# Original Question\n${question}\n`,
    `# Completed Research\n`,
    ...existingStatuses.map(
      (s) => `- ${s.subQuestion}: ${s.confidence} confidence, ${s.papersIngested} papers. ${s.summary}`,
    ),
    `\n# Identified Gaps\n`,
    ...evaluation.gaps.map((g) => `- ${g.subQuestion}: ${g.reason}`),
    `\n# Task`,
    `Generate new research tasks for the gaps above. You MUST call the submit_decomposition tool — do NOT output text.`,
  ].join("\n");

  try {
    const resp = await chatWithTools(
      [
        { role: "system", content: buildCoordinatorPrompt() },
        { role: "user", content: prompt },
      ],
      [SUBMIT_DECOMPOSITION_TOOL],
      config,
    );
    const toolCall = resp.toolCalls.find((c) => c.name === "submit_decomposition");
    if (toolCall != null) {
      const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(toolCall.arguments)));
      if (parsed.success) return parsed.data.subQuestions;
      log.warn(
        { module: "DR" },
        `Redecompose tool call schema validation failed: ${parsed.error.message.slice(0, 100)}`,
      );
    }
  } catch (err) {
    log.warn({ module: "DR" }, `Redecompose failed: ${(err as Error).message.slice(0, 100)}`);
  }

  // Fallback: create tasks from evaluation gaps directly
  log.warn({ module: "DR" }, "Redecompose using gap-based fallback tasks");
  return evaluation.gaps.map((g) =>
    researchTaskSchema.parse({ subQuestion: g.subQuestion, searchQueries: [g.subQuestion] }),
  );
}

/** Strip markdown code fences from LLM JSON output */
function stripMarkdownFences(text: string): string {
  return text.replace(/^```(?:json)?\s*/m, "").replace(/\s*```\s*$/m, "");
}

// ── Harness-driven user checkpoint ─────────────────────────

interface CheckpointOptions {
  header: string;
  question: string;
  options: string[];
  timeoutMs: number;
  defaultResponse: AskUserResponse;
}

/**
 * Pause execution and ask the user for input at a key decision point.
 *
 * Unlike agent-driven ask_user (which agents rarely call), this is
 * triggered by the Orchestrator at mandatory checkpoints.
 * If the user doesn't respond within timeoutMs, returns defaultResponse.
 */
async function askUserCheckpoint(
  registry: UserInteractionRegistry,
  emitDrEvent: DrEventEmitter,
  signal: AbortSignal | undefined,
  opts: CheckpointOptions,
): Promise<AskUserResponse> {
  const interactionId = registry.nextId("orchestrator");
  emitDrEvent("dr_ask_user", {
    interactionId,
    agentId: "orchestrator",
    header: opts.header,
    question: opts.question,
    options: opts.options,
    isCheckpoint: true,
  });
  try {
    return await registry.waitForResponse(interactionId, signal, opts.timeoutMs);
  } catch (err) {
    // AbortError must propagate — user cancelled (教训 #23)
    if (err instanceof Error && err.name === "AbortError") throw err;
    // Other errors (timeout, etc.) → use default
    return opts.defaultResponse;
  }
}
