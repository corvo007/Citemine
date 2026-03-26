import { readFileSync, existsSync } from "node:fs";
import pMap from "p-map";
import { chatComplete } from "@/Providers/LLM";
import { createLibrary, listLibraries } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import { updateQueryStatus, updateQueryAnswer, setQueryError } from "@/Services/Query/QueryRepository";
import { COORDINATOR_TOOLS, executeTool } from "./Tools";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { runResearchAgent } from "./ResearchAgent";
import { runEvaluator } from "./Evaluator";
import { runWriter } from "./Writer";
import { buildCoordinatorPrompt } from "./Prompts";
import {
  deepResearchConfigSchema,
  decompositionResultSchema,
  researchTaskSchema,
  type DeepResearchConfig,
  type ResearchStatus,
  type ResearchTask,
  type EvaluationResult,
} from "@/Types/DeepResearch";
import { InternalError } from "@/Lib/ApiError";
import type { SseWriter } from "@/Lib/SSE";
import { createProgressReporter } from "@/Lib/ProgressReporter";
import type { QueryFilters } from "@/Types/Query";
import { jsonrepair } from "jsonrepair";
import { CandidateCache } from "./CandidateCache";
import { UserInteractionRegistry } from "./UserInteraction";

function loadDrConfig(): DeepResearchConfig {
  const path = "presets/deep_research.json";
  if (!existsSync(path)) throw new InternalError("Missing presets/deep_research.json — required for Deep Research");
  return deepResearchConfigSchema.parse(JSON.parse(readFileSync(path, "utf-8")));
}

export async function deepResearchExecute(
  queryId: string,
  question: string,
  _filters: QueryFilters | undefined,
  write: SseWriter,
  signal?: AbortSignal,
): Promise<void> {
  const settings = getSettings();
  const drLlm = settings.llm.deepResearch;
  const summarizer = settings.llm.summarizer;
  const drConfig = loadDrConfig();

  updateQueryStatus(queryId, "searching");

  const candidateCache = new CandidateCache();
  const userInteraction = new UserInteractionRegistry();
  const progress = createProgressReporter({ sseWriter: write, sseLevel: "paper" });
  registerUserInteraction(queryId, userInteraction);

  try {
    // ① Create research library
    const libraryId = `dr-${queryId}`;
    createLibrary(libraryId, `DR: ${question.slice(0, 50)}`, question);
    write("dr_library_created", { libraryId, displayName: `DR: ${question.slice(0, 50)}` });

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
    );
    write("dr_decomposed", { subQuestions: tasks.map((t) => t.subQuestion) });

    let allStatuses: ResearchStatus[] = [];

    for (let round = 0; round < drConfig.maxRounds; round++) {
      if (signal?.aborted) {
        const err = new Error("Deep Research aborted");
        err.name = "AbortError";
        throw err;
      }

      // ③ Research Agents: parallel
      write("dr_progress", { round: round + 1, agents: tasks.length, phase: "researching" });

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
              },
              drConfig,
            );
          } catch (err) {
            // Only propagate if user actually cancelled — internal timeouts should degrade gracefully
            if (signal?.aborted) throw err;
            console.warn(
              `[DR] Agent r${round + 1}-${i + 1} failed: ${err instanceof Error ? err.message : String(err)}`,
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
        },
        drConfig,
      );

      if (evaluation.sufficient || round === drConfig.maxRounds - 1) {
        // ⑤ Writer: streaming report
        const fullAnswer = await runWriter(
          question,
          evaluation,
          drLlm.writer,
          { libraryId, queryId, agentId: "writer", write, progress, signal, candidateCache, summarizer },
          write,
          drConfig,
          signal,
        );

        updateQueryAnswer(queryId, fullAnswer);
        updateQueryStatus(queryId, "done");
        return;
      }

      // ⑥ Re-decompose gaps
      write("dr_progress", { round: round + 1, phase: "re_decomposing", gaps: evaluation.gaps.length });
      tasks.length = 0;
      const newTasks = await redecompose(question, allStatuses, evaluation, drLlm.coordinator);
      tasks.push(...newTasks);
    }
  } catch (err) {
    setQueryError(queryId, (err as Error).message);
    throw err;
  } finally {
    userInteraction.clear();
    unregisterUserInteraction(queryId);
  }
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
  config: import("@/Types/Settings").LlmProvider,
  write: SseWriter,
  signal: AbortSignal | undefined,
  drConfig: DeepResearchConfig,
  allLibraryIds: string[],
  candidateCache: CandidateCache,
  userInteraction: UserInteractionRegistry,
  summarizer: import("@/Types/Settings").LlmProvider,
): Promise<ResearchTask[]> {
  write("dr_progress", { phase: "coordinator_warmup" });

  const ctx: ToolContext = {
    libraryId,
    queryId: "",
    agentId: "coordinator",
    write,
    progress: createProgressReporter({ sseWriter: write, sseLevel: "paper" }),
    signal,
    allLibraryIds,
    candidateCache,
    userInteraction,
    summarizer,
  };

  const result = await runAgentLoop({
    systemPrompt: buildCoordinatorPrompt(),
    userMessage: [
      `# Research Question\n${question}\n`,
      `# Instructions`,
      `1. Use search_library to search across ALL existing libraries for relevant papers`,
      `2. Use get_paper_details to assess quality of found papers`,
      `3. Use add_to_library to seed high-quality relevant papers into the research library`,
      `4. Use get_corpus_overview to see the seeded library state`,
      `5. Decompose the question into 3-5 sub-questions with search strategies`,
      `6. Output your decomposition as a final text response in JSON format`,
    ].join("\n"),
    tools: COORDINATOR_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxCoordinatorSteps,
    terminalTools: [],
    executeTool,
  });

  // Parse decomposition from final text (strip markdown fences if present)
  if (result.lastResponse?.text != null && result.lastResponse.text.length > 0) {
    const raw = stripMarkdownFences(result.lastResponse.text);
    const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(raw)));
    if (parsed.success) return parsed.data.subQuestions;
  }

  console.warn("[Coordinator] Decomposition parse failed, using single sub-question");
  return [researchTaskSchema.parse({ subQuestion: question, searchQueries: [question] })];
}

// ── Re-decompose ────────────────────────────────────────────

async function redecompose(
  question: string,
  existingStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  config: import("@/Types/Settings").LlmProvider,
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
    `Generate new ResearchTask[] for the gaps above. Each task needs specific search queries.`,
    `Respond in JSON matching DecompositionResult schema.`,
  ].join("\n");

  const raw = await chatComplete(buildCoordinatorPrompt(), prompt, config);
  try {
    const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(stripMarkdownFences(raw))));
    if (parsed.success) return parsed.data.subQuestions;
  } catch (err) {
    console.warn(`[Redecompose] JSON parse failed: ${(err as Error).message.slice(0, 100)}`);
  }

  // Fallback: create tasks from evaluation gaps directly
  console.warn("[Redecompose] Using gap-based fallback tasks");
  return evaluation.gaps.map((g) =>
    researchTaskSchema.parse({ subQuestion: g.subQuestion, searchQueries: [g.subQuestion] }),
  );
}

/** Strip markdown code fences from LLM JSON output */
function stripMarkdownFences(text: string): string {
  return text.replace(/^```(?:json)?\s*/m, "").replace(/\s*```\s*$/m, "");
}
