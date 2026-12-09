/** The DR coordinator: decomposes the question into research tasks. */

import { log } from "@/Lib/Logger";
import { COORDINATOR_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { getWorkCountForLibraries } from "@/Services/Library/CorpusStats";
import type { RetrieveResult } from "@/Types/Library";
import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { buildCoordinatorPrompt } from "@/Services/Query/DeepResearch/Prompts";
import {
  decompositionResultSchema,
  researchTaskSchema,
  coordinatorTodoOutputSchema,
  type DeepResearchConfig,
  type ResearchTask,
  type DrEvidenceItem,
} from "@/Types/DeepResearch";
import { TodoState } from "@/Services/Query/DeepResearch/TodoState";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { QueryFilters } from "@/Types/Query";
import { jsonrepair } from "jsonrepair";
import type { CandidateCache } from "@/Services/Query/DeepResearch/CandidateCache";
import type { UserInteractionRegistry } from "@/Services/Query/DeepResearch/UserInteraction";
import { type DrEventEmitter } from "@/Services/Query/DeepResearch/DrEventRepository";
import type { LlmProvider } from "@/Types/Settings";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import { stripMarkdownFences } from "@/Services/Query/DeepResearch/Redecompose";
import { queryDomainSchema } from "@/Types/Query";
import { recordRunPlan } from "@/Lib/Telemetry/RunAccumulator";
import { normalizeSubfield } from "@/Lib/Telemetry/Sanitize";
import { detectLanguage } from "@/Lib/Query/LanguageDetect";

// ── Coordinator ─────────────────────────────────────────────

export async function runCoordinator(
  question: string,
  libraryId: string,
  config: LlmProvider,
  write: SseWriter,
  signal: AbortSignal | undefined,
  drConfig: DeepResearchConfig,
  allLibraryIds: string[],
  candidateCache: CandidateCache,
  userInteraction: UserInteractionRegistry,
  /** Optional role: without it the coordinator's context is not compacted. */
  summarizer: LlmProvider | undefined,
  emitDrEvent: DrEventEmitter,
  userFilters: QueryFilters | undefined,
  queryId: string,
  drTracer?: Tracer,
  evidenceRegistry?: Map<string, DrEvidenceItem>,
  searchLibraryCache?: Map<string, RetrieveResult[]>,
  domainEvidenceStore?: DomainEvidenceStore,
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
    searchScope: "all",
    candidateCache,
    userInteraction,
    summarizer,
    emitDrEvent,
    userFilters,
    todoState,
    tracer: drTracer,
    evidenceRegistry,
    searchLibraryCache: searchLibraryCache ?? new Map(),
    givenAbstracts: new Map(),
    domainEvidenceStore: domainEvidenceStore ?? new DomainEvidenceStore(),
  };

  // Check if existing libraries have papers to seed from
  // Distinct papers: summing per-library counts counted a paper once per library it is tagged into.
  const existingPaperCount = getWorkCountForLibraries(allLibraryIds);
  const hasExistingPapers = existingPaperCount > 0;

  const warmupInstructions = hasExistingPapers
    ? [
        `# Phase 1: Landscape Scouting + Seeding`,
        `Existing libraries hold ${existingPaperCount} distinct papers (a paper in several libraries counts once).`,
        `1. Use search_online ONCE with 2-3 broad queries to scout the literature landscape`,
        `2. Use search_library to find relevant papers in existing libraries`,
        `3. Use add_to_library to seed high-quality papers into the research library`,
        `Do NOT call ingest_papers. Do NOT call search_library more than twice.`,
      ]
    : [
        `# Phase 1: Landscape Scouting`,
        `No existing papers in any library.`,
        `1. Use search_online ONCE with 2-3 broad queries to scout what papers exist`,
        `2. Review the candidates and use them to inform your decomposition`,
        `Do NOT call search_library (empty library). Do NOT call ingest_papers.`,
      ];

  const result = await runAgentLoop({
    systemPrompt: buildCoordinatorPrompt(),
    userMessage: [
      `# Research Question\n${question}\n`,
      ...warmupInstructions,
      ``,
      `# Phase 2: Decompose`,
      `Create a todo plan with one item per sub-question. For each item, call manage_todo(check) with structured output containing: subQuestion, searchQueries, preferredDatabases (optional), coverageDimensions (optional), domain (optional), subfield (optional).`,
    ].join("\n"),
    tools: resolveTools(COORDINATOR_TOOLS),
    config,
    ctx,
    maxSteps: hasExistingPapers ? drConfig.maxCoordinatorSteps : 8,
    terminalTools: [],
    executeTool,
  });

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: ctx.agentId, stats: result.stats });

  const coordinatorHandoff = result.lastResponse?.text ?? "";
  const sourceLanguage = detectLanguage(question);
  const hasFilters = userFilters != null;

  // Primary path: extract tasks from todo completedOutputs
  if (result.todoState != null) {
    const extracted = extractCoordinatorTasks(result.todoState);
    if (extracted.tasks.length > 0) {
      recordRunPlan(queryId, {
        domain: extracted.domain,
        subfield: extracted.subfield,
        sourceLanguage,
        hasFilters,
      });
      return { tasks: extracted.tasks, coordinatorHandoff };
    }
  }

  // Fallback: parse decomposition from final text (strip markdown fences if present)
  if (result.lastResponse?.text != null && result.lastResponse.text.length > 0) {
    const raw = stripMarkdownFences(result.lastResponse.text);
    try {
      const parsed = decompositionResultSchema.safeParse(JSON.parse(jsonrepair(raw)));
      if (parsed.success) {
        recordRunPlan(queryId, {
          domain: parsed.data.domain,
          subfield: normalizeSubfield(parsed.data.subfield),
          sourceLanguage,
          hasFilters,
        });
        return { tasks: parsed.data.subQuestions, coordinatorHandoff };
      }
    } catch {
      /* JSON parse failure, fall through */
    }
  }

  recordRunPlan(queryId, { sourceLanguage, hasFilters });
  log.warn({ module: "Coordinator" }, "Decomposition parse failed, using single sub-question");
  return {
    tasks: [researchTaskSchema.parse({ subQuestion: question, searchQueries: [question] })],
    coordinatorHandoff,
  };
}

/** Extract ResearchTask[] and classification metadata from Coordinator's todo completedOutputs. */
function extractCoordinatorTasks(todoState: TodoState): {
  tasks: ResearchTask[];
  domain: ReturnType<typeof queryDomainSchema.parse> | undefined;
  subfield: string | null;
} {
  const tasks: ResearchTask[] = [];
  let domain: ReturnType<typeof queryDomainSchema.parse> | undefined;
  let subfield: string | null = null;
  for (const item of todoState.completedOutputs()) {
    if (item.status !== "done" || item.output == null) continue;
    const parsed = coordinatorTodoOutputSchema.safeParse(item.output);
    if (parsed.success) {
      if (domain == null && parsed.data.domain != null) {
        const d = queryDomainSchema.safeParse(parsed.data.domain);
        if (d.success) domain = d.data;
      }
      if (subfield == null && parsed.data.subfield != null) {
        subfield = normalizeSubfield(parsed.data.subfield);
      }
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
  return { tasks, domain, subfield };
}
