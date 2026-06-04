import { runWithLogContext, log } from "@/Lib/Logger";
import { ServiceDownError } from "@/Lib/ServiceHealth";
import pMap from "p-map";
import { chatWithTools, type ToolSpec } from "@/Providers/LLM";
import { createLibrary, listLibraries } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import { preflightCheck } from "@/Services/Preflight";
import {
  updateQueryStatus,
  updateQueryAnswer,
  setQueryError,
  finalizeQueryAbort,
} from "@/Services/Query/QueryRepository";
import { COORDINATOR_TOOLS, executeTool } from "./Tools";
import { getLibraryWorkCount } from "@/Services/Library/PaperRepository";
import type { RetrieveResult } from "@/Types/Library";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { runResearchAgent } from "./ResearchAgent";
import { runEvaluator } from "./Evaluator";
import { runWriter } from "./Writer";
import { buildCoordinatorPrompt } from "./Prompts";
import {
  decompositionResultSchema,
  researchTaskSchema,
  coordinatorTodoOutputSchema,
  type DeepResearchConfig,
  type ResearchStatus,
  type ResearchTask,
  type EvaluationResult,
  type WriterHandoff,
} from "@/Types/DeepResearch";
import { TodoState } from "./TodoState";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { QueryFilters } from "@/Types/Query";
import { jsonrepair } from "jsonrepair";
import { CandidateCache } from "./CandidateCache";
import { UserInteractionRegistry } from "./UserInteraction";
import { createDrEventEmitter, type DrEventEmitter } from "./DrEventRepository";
import type { LlmProvider } from "@/Types/Settings";
import type { AskUserResponse } from "@/Types/DeepResearch";
import { getCorpusOverview } from "@/Services/Library/PaperRepository";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { isTracingEnabled, createTracer, nullTracer, writeTraceFiles, PID } from "@/Lib/Pipeline/Tracer";

/** Build context for Round 2+ researchers: carry forward all findings + evaluator assessment. */
function buildRoundContext(allStatuses: ResearchStatus[], evaluation: EvaluationResult): string {
  const parts: string[] = [];
  parts.push("## Previous Research Findings");
  for (const s of allStatuses) {
    parts.push(`- **${s.subQuestion}** (${s.confidence} confidence, ${s.papersIngested} papers): ${s.summary}`);
  }
  if (evaluation.overallAssessment.length > 0) {
    parts.push(`\n## Evaluator Assessment\n${evaluation.overallAssessment}`);
  }
  if (evaluation.gaps.length > 0) {
    parts.push("\n## Identified Gaps");
    for (const g of evaluation.gaps) parts.push(`- ${g.subQuestion}: ${g.reason}`);
  }
  if (evaluation.conflicts.length > 0) {
    parts.push("\n## Conflicts Requiring Resolution");
    for (const c of evaluation.conflicts) parts.push(`- ${c.claim} (papers: ${c.papers.join(", ")})`);
  }
  return parts.join("\n");
}

/** Build handoff for Writer: pass raw free-text from agents, structured only for code-computed data. */
function buildWriterHandoff(
  question: string,
  allStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  libraryId: string,
): WriterHandoff {
  const corpus = getCorpusOverview(libraryId);
  const years = Object.keys(corpus.byYear)
    .map(Number)
    .filter((y) => y > 0)
    .sort();

  return {
    question,
    researchSummaries: allStatuses.map((s) => s.summary).filter((s) => s.length > 0),
    evaluatorAssessment: evaluation.overallAssessment ?? "",
    corpusOverview: {
      totalPapers: corpus.totalPapers,
      fullTextRate: corpus.totalPapers > 0 ? corpus.fullText / corpus.totalPapers : 0,
      yearRange: [years[0] ?? 0, years[years.length - 1] ?? 0],
      topJournals: corpus.topJournals.slice(0, 5),
    },
  };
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
    const drConfig = settings.deepResearch;

    updateQueryStatus(queryId, "searching");
    preflightCheck(settings, "deep_research");

    const candidateCache = new CandidateCache();
    const userInteraction = new UserInteractionRegistry();
    const emitDrEvent = createDrEventEmitter(queryId, write);
    const progress = createProgressReporter({ sseWriter: write, sseLevel: "paper" });
    const tracer = isTracingEnabled() ? createTracer(queryId) : nullTracer;
    registerUserInteraction(queryId, userInteraction);
    const evidenceRegistry = new Map<string, RetrieveResult>();
    const searchLibraryCache = new Map<string, RetrieveResult[]>();

    const drDisplayName = `DR: ${question.slice(0, 50)}`;
    const drLib = createLibrary(drDisplayName, question);
    const libraryId = drLib.id;
    try {
      // ① Create research library
      emitDrEvent("dr_library_created", { libraryId, displayName: drDisplayName });

      const allLibraryIds = listLibraries().map((l) => l.id);

      // ② Coordinator: warm-up + decompose
      let { tasks, coordinatorHandoff } = await runCoordinator(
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
        evidenceRegistry,
        searchLibraryCache,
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
          signal,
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
                  evidenceRegistry,
                  searchLibraryCache,
                },
                drConfig,
                coordinatorHandoff,
              );
            } catch (err) {
              // Only propagate if user actually cancelled ��� internal timeouts should degrade gracefully
              if (signal?.aborted === true) throw err;
              if (err instanceof ServiceDownError) throw err;
              log.warn(
                { module: "DR" },
                `Agent r${round + 1}-${i + 1} failed: ${err instanceof Error ? err.message : String(err)}`,
              );
              return {
                subQuestion: task.subQuestion,
                papersIngested: 0,
                confidence: "low" as const,
                summary: `Agent failed: ${err instanceof Error ? err.message : "unknown error"}`,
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
            evidenceRegistry,
            searchLibraryCache,
          },
          drConfig,
        );

        if (evaluation.sufficient || round === drConfig.maxRounds - 1) {
          // ⑤ Writer — build structured handoff from Evaluator + Researcher outputs
          const handoff = buildWriterHandoff(question, allStatuses, evaluation, libraryId);
          const fullAnswer = await runWriter(
            question,
            handoff,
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
              allLibraryIds,
              evidenceRegistry,
              searchLibraryCache,
            },
            drConfig,
            signal,
          );

          updateQueryAnswer(queryId, fullAnswer);
          updateQueryStatus(queryId, "done");
          return;
        }

        // ⑤b Evaluator found gaps — auto-redecompose without user checkpoint
        // (Only one checkpoint exists: after Coordinator. All subsequent decisions are autonomous.)

        // ⑥ Re-decompose gaps + unverified claims
        emitDrEvent("dr_progress", { round: round + 1, phase: "re_decomposing", gaps: evaluation.gaps.length });
        tasks.length = 0;
        const gapTasks = await redecompose(question, allStatuses, evaluation, drLlm.coordinator, signal);
        // Extended CoVe: add tasks for unverified claims (if any)
        const unverifiedTasks = (evaluation.unverifiedClaims ?? []).map((uc) =>
          researchTaskSchema.parse({
            subQuestion: `Verify: ${uc.claim}`,
            searchQueries: [uc.verificationQuery ?? uc.claim],
          }),
        );
        tasks.push(...gapTasks, ...unverifiedTasks);

        // Update context for Round 2+ researchers: carry forward all findings + evaluator assessment
        coordinatorHandoff = buildRoundContext(allStatuses, evaluation);
      }
    } catch (err) {
      if (err instanceof Error && (err.name === "AbortError" || (signal != null && signal.aborted))) {
        finalizeQueryAbort(queryId);
        return;
      }
      if (err instanceof ServiceDownError) {
        const paperCount = getLibraryWorkCount(libraryId);
        const msg = `Critical service unavailable (${err.service}). Research aborted. ${paperCount} papers preserved in research library.`;
        setQueryError(queryId, msg);
        emitDrEvent("dr_critical_error", { service: err.service, message: msg, papersPreserved: paperCount });
        log.error({ module: "DR" }, msg);
        return;
      }
      setQueryError(queryId, (err as Error).message);
      throw err;
    } finally {
      writeTraceFiles(queryId, tracer);
      userInteraction.clear();
      unregisterUserInteraction(queryId);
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
  evidenceRegistry?: Map<string, RetrieveResult>,
  searchLibraryCache?: Map<string, RetrieveResult[]>,
): Promise<{ tasks: ResearchTask[]; coordinatorHandoff: string }> {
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
    evidenceRegistry,
    searchLibraryCache: searchLibraryCache ?? new Map(),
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

  const coordinatorHandoff = result.lastResponse?.text ?? "";

  // Primary path: extract tasks from todo completedOutputs
  if (result.todoState != null) {
    const tasks = extractCoordinatorTasks(result.todoState);
    if (tasks.length > 0) return { tasks, coordinatorHandoff };
  }

  // Fallback: parse decomposition from final text (strip markdown fences if present)
  if (result.lastResponse?.text != null && result.lastResponse.text.length > 0) {
    const raw = stripMarkdownFences(result.lastResponse.text);
    try {
      const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(raw)));
      if (parsed.success) return { tasks: parsed.data.subQuestions, coordinatorHandoff };
    } catch {
      /* JSON parse failure, fall through */
    }
  }

  log.warn({ module: "Coordinator" }, "Decomposition parse failed, using single sub-question");
  return {
    tasks: [researchTaskSchema.parse({ subQuestion: question, searchQueries: [question] })],
    coordinatorHandoff,
  };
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
  signal?: AbortSignal,
): Promise<ResearchTask[]> {
  const sections = [
    `# Original Question\n${question}\n`,
    `# Completed Research\n`,
    ...existingStatuses.map(
      (s) => `- ${s.subQuestion}: ${s.confidence} confidence, ${s.papersIngested} papers. ${s.summary}`,
    ),
  ];
  if (evaluation.overallAssessment.length > 0) {
    sections.push(`\n# Evaluator Assessment\n${evaluation.overallAssessment}`);
  }
  sections.push(
    `\n# Identified Gaps\n`,
    ...evaluation.gaps.map((g) => `- ${g.subQuestion}: ${g.reason}`),
    `\n# Task`,
    `Generate new research tasks for the gaps above. You MUST call the submit_decomposition tool — do NOT output text.`,
  );
  const prompt = sections.join("\n");

  try {
    const resp = await chatWithTools(
      [
        { role: "system", content: buildCoordinatorPrompt() },
        { role: "user", content: prompt },
      ],
      [SUBMIT_DECOMPOSITION_TOOL],
      config,
      signal,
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
    options: opts.options.map((label) => ({ label })),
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
