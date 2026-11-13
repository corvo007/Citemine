import { runWithLogContext, log } from "@/Lib/Logger";
import { DiscourseQueueService } from "@/Services/Discourse/DiscourseQueueService";
import { ServiceDownError } from "@/Lib/ServiceHealth";
import pMap from "p-map";
import { chatWithTools, type ToolSpec } from "@/Providers/LLM";
import { setTimeout as delay } from "node:timers/promises";

/** Gap between parallel researcher starts. Step 1 of a researcher took 3–15 s in the BNCT traces. */
const RESEARCHER_START_STAGGER_MS = 3000;
import { listLibraries } from "@/Services/Library";
import { prepareResearchLibrary } from "./ResearchLibrary";
import { getSettings } from "@/Services/Settings";
import { preflightCheck } from "@/Services/Preflight";
import { prewarmOcr } from "@/Services/Ingestion/OCR";
import {
  addQueryDuration,
  clearQueryError,
  completeDrQuery,
  getQueryStatus,
  updateQueryStatus,
  updateQueryAnswer,
  setQueryError,
  finalizeQueryAbort,
} from "@/Services/Query/QueryRepository";
import { BadRequestError, NotFoundError } from "@/Lib/ApiError";
import { COORDINATOR_TOOLS, executeTool } from "./Tools";
import {
  getLibraryWorkCount,
  getPaperExternalIds,
  getPaperMetadata,
  getWorkCountForLibraries,
} from "@/Services/Library/PaperRepository";
import type { PaperMention, RetrieveResult } from "@/Types/Library";
import { formatCitedPapers } from "@/Lib/PaperMentions";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { runResearchAgent } from "./ResearchAgent";
import { runEvaluator } from "./Evaluator";
import { runWriter } from "./Writer";
import { buildCoordinatorPrompt } from "./Prompts";
import {
  canonicalizeMandatoryDisclosureSections,
  decompositionResultSchema,
  drCheckpointSchema,
  researchTaskSchema,
  coordinatorTodoOutputSchema,
  type DeepResearchConfig,
  type ResearchStatus,
  type ResearchTask,
  type EvaluationResult,
  type WriterHandoff,
  type DrCheckpoint,
  type DrCheckpointPayload,
  type DrEvidenceItem,
  type UnverifiedClaim,
  type VerificationTarget,
  type CanonicalMandatoryDisclosureSection,
} from "@/Types/DeepResearch";
import { TodoState } from "./TodoState";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { isTaskRunning } from "@/Lib/Pipeline/TaskRegistry";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { QueryFilters } from "@/Types/Query";
import { jsonrepair } from "jsonrepair";
import { CandidateCache } from "./CandidateCache";
import { UserInteractionRegistry } from "./UserInteraction";
import {
  createDrEventEmitter,
  getLastDrEvent,
  hasDrCheckpoint,
  releaseDrRunCounters,
  replaceDrCheckpoint,
  sumAgentCost,
  type DrEventEmitter,
} from "./DrEventRepository";
import type { LlmProvider } from "@/Types/Settings";
import type { AskUserResponse } from "@/Types/DeepResearch";
import { RESEARCH_PLAN_CHECKPOINT, RESEARCH_PLAN_OPTIONS } from "@/Types/ResearchPlan";
import { getCorpusOverview } from "@/Services/Library/PaperRepository";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { isTracingEnabled, createTracer, nullTracer, writeTraceFiles, PID } from "@/Lib/Pipeline/Tracer";
import { DomainEvidenceStore } from "./DomainEvidenceStore";
import { domainSourcesInPlay } from "./SourceActivity";

interface VerificationWork {
  id: string;
  target?: VerificationTarget;
  claims: string[];
  affectedClaims: string[];
  queries: string[];
  reasons: string[];
  blocking: boolean;
  materiality?: "main_conclusion" | "section_only";
  mandatorySections: CanonicalMandatoryDisclosureSection[];
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeDoi(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/[.,;]+$/u, "")
    .toLowerCase();
}

function normalizePmid(value: string): string {
  return value
    .trim()
    .replace(/^pmid:\s*/i, "")
    .replace(/\s+/g, "");
}

function normalizeNctId(value: string): string {
  return value.trim().replace(/\s+/g, "").toUpperCase();
}

function normalizeVerificationTarget(target: VerificationTarget): VerificationTarget {
  return {
    entity: target.entity,
    doi: target.doi != null ? normalizeDoi(target.doi) : undefined,
    pmid: target.pmid != null ? normalizePmid(target.pmid) : undefined,
    nctId: target.nctId != null ? normalizeNctId(target.nctId) : undefined,
  };
}

function verificationTargetAliases(target: VerificationTarget): string[] {
  const normalized = normalizeVerificationTarget(target);
  if (normalized.entity === "trial") {
    return normalized.nctId != null ? [`trial:nct:${normalized.nctId}`] : [];
  }
  return [
    normalized.doi != null ? `publication:doi:${normalized.doi}` : null,
    normalized.pmid != null ? `publication:pmid:${normalized.pmid}` : null,
  ].filter((alias): alias is string => alias != null);
}

function mergeVerificationTargets(
  left: VerificationTarget | undefined,
  right: VerificationTarget | undefined,
): VerificationTarget | undefined {
  if (left == null) return right;
  if (right == null) return left;
  if (left.entity !== right.entity) return left;
  return normalizeVerificationTarget({
    entity: left.entity,
    doi: left.doi ?? right.doi,
    pmid: left.pmid ?? right.pmid,
    nctId: left.nctId ?? right.nctId,
  });
}

/**
 * Build a scheduling-only view of Evaluator claims. The original claim array remains intact for
 * Writer handoff and audit; grouping here only prevents multiple agents chasing the same source.
 */
function groupVerificationWork(claims: UnverifiedClaim[]): VerificationWork[] {
  type MutableWork = Omit<VerificationWork, "id"> & { aliases: Set<string> };
  const groups: MutableWork[] = [];
  const aliasToGroup = new Map<string, MutableWork>();

  for (const claim of claims) {
    const query = (claim.verificationQuery ?? claim.claim).trim();
    const target = claim.target != null ? normalizeVerificationTarget(claim.target) : undefined;
    const aliases =
      target != null && verificationTargetAliases(target).length > 0
        ? verificationTargetAliases(target)
        : [`query:${normalizeWhitespace(query)}`];
    const matchedGroups = [
      ...new Set(aliases.map((alias) => aliasToGroup.get(alias)).filter((group) => group != null)),
    ];
    let group = matchedGroups[0];
    if (group == null) {
      group = {
        target,
        claims: [claim.claim],
        affectedClaims: claim.affectedClaims ?? [],
        queries: query.length > 0 ? [query] : [],
        reasons: claim.reason != null ? [claim.reason] : [],
        blocking: claim.blocking === true,
        materiality: claim.materiality,
        mandatorySections: canonicalizeMandatoryDisclosureSections(claim.mandatorySections),
        aliases: new Set(aliases),
      };
      groups.push(group);
    } else {
      const primaryGroup = group;
      for (const duplicate of matchedGroups.slice(1)) {
        group.target = mergeVerificationTargets(group.target, duplicate.target);
        group.claims.push(...duplicate.claims.filter((value) => !primaryGroup.claims.includes(value)));
        group.affectedClaims.push(
          ...duplicate.affectedClaims.filter((value) => !primaryGroup.affectedClaims.includes(value)),
        );
        group.queries.push(...duplicate.queries.filter((value) => !primaryGroup.queries.includes(value)));
        group.reasons.push(...duplicate.reasons.filter((value) => !primaryGroup.reasons.includes(value)));
        group.blocking ||= duplicate.blocking;
        if (duplicate.materiality === "main_conclusion") group.materiality = "main_conclusion";
        group.mandatorySections.push(
          ...duplicate.mandatorySections.filter((value) => !primaryGroup.mandatorySections.includes(value)),
        );
        for (const alias of duplicate.aliases) group.aliases.add(alias);
        groups.splice(groups.indexOf(duplicate), 1);
      }
      group.target = mergeVerificationTargets(group.target, target);
      if (!group.claims.includes(claim.claim)) group.claims.push(claim.claim);
      for (const affectedClaim of claim.affectedClaims ?? []) {
        if (!group.affectedClaims.includes(affectedClaim)) group.affectedClaims.push(affectedClaim);
      }
      if (query.length > 0 && !group.queries.includes(query)) group.queries.push(query);
      if (claim.reason != null && !group.reasons.includes(claim.reason)) group.reasons.push(claim.reason);
      group.blocking ||= claim.blocking === true;
      if (claim.materiality === "main_conclusion") group.materiality = "main_conclusion";
      for (const section of canonicalizeMandatoryDisclosureSections(claim.mandatorySections)) {
        if (!group.mandatorySections.includes(section)) group.mandatorySections.push(section);
      }
      for (const alias of aliases) group.aliases.add(alias);
    }
    for (const alias of group.aliases) aliasToGroup.set(alias, group);
  }

  return groups.map(({ aliases: _aliases, ...work }, index) => ({ id: `V${index + 1}`, ...work }));
}

function verificationWorkToClaim(work: VerificationWork): UnverifiedClaim {
  return {
    claim: work.claims[0] ?? formatVerificationTarget(work.target),
    verificationQuery: work.queries[0],
    reason: work.reasons[0],
    blocking: work.blocking,
    target: work.target,
    affectedClaims: work.affectedClaims.length > 0 ? work.affectedClaims : undefined,
    materiality: work.materiality,
    mandatorySections: work.mandatorySections.length > 0 ? work.mandatorySections : undefined,
  };
}

function targetsOverlap(left: VerificationTarget, right: VerificationTarget): boolean {
  const rightAliases = new Set(verificationTargetAliases(right));
  return verificationTargetAliases(left).some((alias) => rightAliases.has(alias));
}

function paperResolvesPublicationTarget(paperId: string, target: VerificationTarget, libraryId: string): boolean {
  if (target.entity !== "publication") return false;
  const paper = getPaperMetadata(paperId, libraryId);
  if (paper == null || (!paper.fullTextAvailable && (paper.abstract?.trim().length ?? 0) === 0)) return false;
  const ids = getPaperExternalIds(paperId, libraryId);
  if (ids == null) return false;

  const comparisons: boolean[] = [];
  if (target.doi != null && ids.doi != null) comparisons.push(normalizeDoi(target.doi) === normalizeDoi(ids.doi));
  if (target.pmid != null && ids.pmid != null) comparisons.push(normalizePmid(target.pmid) === normalizePmid(ids.pmid));
  return comparisons.length > 0 && comparisons.every(Boolean);
}

export function updateUnresolvedClaimLedger(
  existing: UnverifiedClaim[],
  evaluation: EvaluationResult,
  libraryId: string,
): UnverifiedClaim[] {
  const resolvedTargets = (evaluation.resolvedVerificationTargets ?? [])
    .filter((resolution) =>
      resolution.evidencePaperIds.some((paperId) =>
        paperResolvesPublicationTarget(paperId, resolution.target, libraryId),
      ),
    )
    .map((resolution) => resolution.target);
  const retained = existing.filter((claim) => {
    const target = claim.target;
    return target == null || !resolvedTargets.some((resolvedTarget) => targetsOverlap(target, resolvedTarget));
  });
  return [...retained, ...(evaluation.unverifiedClaims ?? [])];
}

function formatVerificationTarget(target: VerificationTarget | undefined): string {
  if (target == null) return "unspecified source";
  if (target.entity === "trial") return target.nctId ?? "trial record";
  return target.doi != null ? `DOI ${target.doi}` : target.pmid != null ? `PMID ${target.pmid}` : "publication";
}

function mergeNextRoundTasks(gapTasks: ResearchTask[], verificationWork: VerificationWork[]): ResearchTask[] {
  const workById = new Map(verificationWork.map((work) => [work.id, work]));
  const taskGroups: Array<{ tasks: ResearchTask[]; ids: Set<string> }> = [];

  for (const task of gapTasks) {
    const validIds = new Set((task.coversVerificationTargets ?? []).filter((id) => workById.has(id)));
    const matchedGroups = taskGroups.filter((group) => [...validIds].some((id) => group.ids.has(id)));
    const primary = matchedGroups[0];
    if (primary == null) {
      taskGroups.push({ tasks: [task], ids: validIds });
      continue;
    }
    primary.tasks.push(task);
    for (const id of validIds) primary.ids.add(id);
    for (const duplicate of matchedGroups.slice(1)) {
      primary.tasks.push(...duplicate.tasks);
      for (const id of duplicate.ids) primary.ids.add(id);
      taskGroups.splice(taskGroups.indexOf(duplicate), 1);
    }
  }

  const claimedTargets = new Set<string>();
  const mergedGapTasks = taskGroups.map((group) => {
    const ids = [...group.ids];
    for (const id of ids) claimedTargets.add(id);
    const exactQueries = ids.flatMap((id) => workById.get(id)?.queries ?? []);
    const taskQueries = group.tasks.flatMap((task) => task.searchQueries);
    const preferredDatabases = [...new Set(group.tasks.flatMap((task) => task.preferredDatabases ?? []))];
    const qualityTiers = group.tasks.map((task) => task.minQualityTier).filter((tier): tier is number => tier != null);
    return researchTaskSchema.parse({
      subQuestion: [...new Set(group.tasks.map((task) => task.subQuestion))].join(" / "),
      searchQueries: [...new Set([...exactQueries, ...taskQueries])],
      preferredDatabases: preferredDatabases.length > 0 ? preferredDatabases : undefined,
      minQualityTier: qualityTiers.length > 0 ? Math.max(...qualityTiers) : undefined,
      coversVerificationTargets: ids.length > 0 ? ids : undefined,
    });
  });

  const forcedBlockingTasks = verificationWork
    .filter((work) => work.blocking && !claimedTargets.has(work.id))
    .map((work) =>
      researchTaskSchema.parse({
        subQuestion: `Verify blocking source: ${formatVerificationTarget(work.target)}`,
        searchQueries: work.queries.length > 0 ? work.queries : work.claims,
        coversVerificationTargets: [work.id],
      }),
    );

  const blockingCoveredTasks = mergedGapTasks.filter((task) =>
    (task.coversVerificationTargets ?? []).some((id) => workById.get(id)?.blocking === true),
  );
  const otherTasks = mergedGapTasks.filter(
    (task) => !(task.coversVerificationTargets ?? []).some((id) => workById.get(id)?.blocking === true),
  );
  const ordered = [...blockingCoveredTasks, ...forcedBlockingTasks, ...otherTasks];
  const seen = new Set<string>();
  return ordered.filter((task) => {
    const targetIds = [...(task.coversVerificationTargets ?? [])].sort().join(",");
    const signature = `${targetIds}\n${normalizeWhitespace(task.subQuestion)}\n${task.searchQueries.map(normalizeWhitespace).join("\n")}`;
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}

/** Build context for Round 2+ researchers: carry forward all findings + evaluator assessment. */
function buildRoundContext(
  allStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  unresolvedClaims: UnverifiedClaim[],
): string {
  const parts: string[] = [];
  parts.push("## Previous Research Findings");
  for (const s of allStatuses) {
    parts.push(`- **${s.subQuestion}** (${s.papersIngested} papers ingested): ${s.summary}`);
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
  if (unresolvedClaims.length > 0) {
    parts.push("\n## Source Verification Claims");
    for (const claim of unresolvedClaims) {
      const target = claim.target != null ? ` [${formatVerificationTarget(claim.target)}]` : "";
      const priority = claim.blocking === true ? "BLOCKING" : "non-blocking";
      parts.push(`- ${priority}${target}: ${claim.claim}`);
    }
  }
  return parts.join("\n");
}

/** Build handoff for Writer: pass raw free-text from agents, structured only for code-computed data. */
function buildWriterHandoff(
  question: string,
  allStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  libraryId: string,
  domainEvidenceStore: DomainEvidenceStore,
  unresolvedClaims: UnverifiedClaim[],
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
      topJournals: corpus.topJournals.slice(0, 5).map((j) => j.journal),
    },
    domainEvidence: domainEvidenceStore.handoffIndex(),
    keyPaperIds: evaluation.keyPaperIds,
    verifiedClaims: evaluation.verifiedClaims,
    conflicts: evaluation.conflicts,
    unresolvedSourceClaims: groupVerificationWork(unresolvedClaims).map(verificationWorkToClaim),
  };
}

export async function deepResearchExecute(
  queryId: string,
  question: string,
  filters: QueryFilters | undefined,
  write: SseWriter,
  signal?: AbortSignal,
  overrides?: {
    deepResearchLlm?: {
      coordinator: LlmProvider;
      researcher: LlmProvider;
      evaluator: LlmProvider;
      writer: LlmProvider;
    };
    summarizer?: LlmProvider;
  },
  /** Continue a failed run after its last completed stage instead of starting over. */
  resumeFrom?: DrCheckpoint,
  /** Papers the question cites with @: the coordinator plans around them, researchers read them first. */
  mentions: PaperMention[] = [],
): Promise<void> {
  return runWithLogContext({ queryId, mode: "deep_research" }, async () => {
    DiscourseQueueService.getInstance().yieldExecution(5000);
    const startedAt = Date.now();
    const settings = getSettings();
    const drLlm = overrides?.deepResearchLlm ?? settings.llm.deepResearch;
    const summarizer = overrides?.summarizer ?? settings.llm.summarizer;
    const drConfig = settings.deepResearch;
    const citedPapers = resolvePaperMentions(mentions, "skip");
    const plannedQuestion =
      citedPapers.length > 0
        ? `${question}\n\nPapers the user cited (written as @ in the question); research reads each one first:\n${formatCitedPapers(citedPapers)}`
        : question;

    updateQueryStatus(queryId, "searching");
    preflightCheck(settings, "deep_research");
    prewarmOcr(); // the researchers ingest papers: the PDF extractor loads its models meanwhile

    const candidateCache = new CandidateCache();
    const userInteraction = new UserInteractionRegistry();
    const emitDrEvent = createDrEventEmitter(queryId, write);
    const progress = createProgressReporter({ sseWriter: write, sseLevel: "paper" });
    const tracer = isTracingEnabled() ? createTracer(queryId) : nullTracer;
    registerUserInteraction(queryId, userInteraction);
    const evidenceRegistry = new Map<string, DrEvidenceItem>();
    const searchLibraryCache = new Map<string, RetrieveResult[]>();
    const domainEvidenceStore = new DomainEvidenceStore();

    const { library: researchLibrary, created: libraryCreated } = prepareResearchLibrary(
      queryId,
      question,
      resumeFrom?.libraryId,
    );
    const libraryId = researchLibrary.id;
    try {
      // ① Create research library (a resume whose collection was deleted gets a new one)
      if (libraryCreated) {
        emitDrEvent("dr_library_created", { libraryId, displayName: researchLibrary.displayName });
      }
      const allLibraryIds = listLibraries().map((l) => l.id);
      let tasks: ResearchTask[];
      let coordinatorHandoff: string;
      let evaluationDimensions: ResearchTask[];
      let allStatuses: ResearchStatus[] = [];
      let unresolvedClaimLedger: UnverifiedClaim[] = [];
      if (resumeFrom != null) {
        tasks = [...resumeFrom.tasks];
        // Any other stage rebuilds the briefing before a researcher runs again.
        coordinatorHandoff = resumeFrom.stage === "research_in_progress" ? resumeFrom.coordinatorHandoff : "";
        evaluationDimensions = resumeFrom.evaluationDimensions;
        allStatuses = resumeFrom.statuses;
        unresolvedClaimLedger = resumeFrom.unresolvedClaims;
        domainEvidenceStore.restoreReportReferences(resumeFrom.domainEvidence);
        domainEvidenceStore.activity.restore(resumeFrom.sourceActivity, resumeFrom.paperSearches);
        // Restored sections cite records and chunks that no tool call of this process has registered.
        for (const item of domainEvidenceStore.list()) evidenceRegistry.set(item.canonicalId, item);
        if (resumeFrom.stage === "writing") {
          for (const result of resumeFrom.paperEvidence) {
            evidenceRegistry.set(result.objectId, { kind: "paper_chunk", canonicalId: result.objectId, result });
          }
        }
        const writerProgress = resumeFrom.stage === "writing" ? resumeFrom.progress : undefined;
        const stage =
          writerProgress?.finalAbstract != null
            ? "assembly"
            : writerProgress?.availability != null
              ? "final_abstract"
              : writerProgress?.revisionComplete === true
                ? "final_availability"
                : writerProgress?.reviewFeedback != null
                  ? "revising"
                  : writerProgress?.draftAvailability != null
                    ? "reviewing"
                    : resumeFrom.stage;
        emitDrEvent("dr_progress", { phase: "resumed", stage, round: resumeFrom.round + 1 });
      } else {
        // ② Coordinator: warm-up + decompose
        ({ tasks, coordinatorHandoff } = await runCoordinator(
          plannedQuestion,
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
          domainEvidenceStore,
        ));
        emitDrEvent("dr_decomposed", { subQuestions: tasks.map((t) => t.subQuestion), revisedByUser: false });

        // ② Checkpoint: let user review decomposition before committing resources
        const decompositionReview = await askUserCheckpoint(userInteraction, emitDrEvent, signal, {
          header: "Research Plan",
          question: `I'll investigate these ${tasks.length} sub-questions:\n${tasks.map((t, i) => `${i + 1}. ${t.subQuestion}`).join("\n")}\n\nWould you like to adjust?`,
          options: [RESEARCH_PLAN_OPTIONS.proceed, RESEARCH_PLAN_OPTIONS.modify],
          timeoutMs: 60_000,
          defaultResponse: { selectedOptions: [RESEARCH_PLAN_OPTIONS.proceed], freeText: "" },
          plan: tasks.map((t) => t.subQuestion),
        });
        // If user provided modifications, try to incorporate them
        if (decompositionReview.freeText != null && decompositionReview.freeText.length > 10) {
          log.info({ module: "DR" }, `User modified decomposition: ${decompositionReview.freeText.slice(0, 200)}`);
          // Re-decompose with user feedback
          const userGuidedTasks = await redecompose(
            plannedQuestion + `\n\nUser feedback on research plan: ${decompositionReview.freeText}`,
            [],
            { sufficient: false, coverage: {}, gaps: [], conflicts: [], overallAssessment: "" },
            drLlm.coordinator,
            signal,
          );
          if (userGuidedTasks.length > 0) {
            tasks.length = 0;
            tasks.push(...userGuidedTasks);
            emitDrEvent("dr_decomposed", { subQuestions: tasks.map((t) => t.subQuestion), revisedByUser: true });
          }
        }

        // The Evaluator must keep judging the Coordinator's original research dimensions. Round-2
        // verification tasks are evidence-gathering work, not new independent dimensions.
        evaluationDimensions = tasks.map((task) => ({
          ...task,
          searchQueries: [...task.searchQueries],
          preferredDatabases: task.preferredDatabases != null ? [...task.preferredDatabases] : undefined,
          coversVerificationTargets:
            task.coversVerificationTargets != null ? [...task.coversVerificationTargets] : undefined,
        }));
      }

      // Persisted at each stage boundary, after each finished researcher and after each completed
      // section, so a failed run resumes after the last work that was saved.
      const emitCheckpoint = (round: number, payload: DrCheckpointPayload): void => {
        const base = {
          libraryId,
          filters,
          round,
          tasks,
          evaluationDimensions,
          statuses: allStatuses,
          unresolvedClaims: unresolvedClaimLedger,
          domainEvidence: domainEvidenceStore.list(),
          sourceActivity: domainEvidenceStore.activity.list(),
          paperSearches: domainEvidenceStore.activity.listPaperSearches(),
        };
        // Database only: the checkpoint can exceed a megabyte and the client never needs it.
        replaceDrCheckpoint(queryId, drCheckpointSchema.parse({ ...base, ...payload }));
      };

      for (let round = resumeFrom?.round ?? 0; round < drConfig.maxRounds; round++) {
        if (signal?.aborted === true) {
          const err = new Error("Deep Research aborted");
          err.name = "AbortError";
          throw err;
        }

        const resumedRound = resumeFrom != null && round === resumeFrom.round;
        // Researchers of this round that an in-progress checkpoint already holds. Only the rest run.
        const completedByIndex = new Map<number, ResearchStatus>();
        if (resumedRound && resumeFrom.stage === "research_in_progress") {
          for (const { taskIndex, status } of resumeFrom.roundStatuses) completedByIndex.set(taskIndex, status);
        }
        if (!resumedRound || resumeFrom.stage === "research_in_progress") {
          // ③ Research Agents: parallel
          const pending = tasks.map((_, index) => index).filter((index) => !completedByIndex.has(index));
          tracer.event("dr_round", { pid: PID.DR_AGENTS, attrs: { round: round + 1, taskCount: pending.length } });
          emitDrEvent("dr_role_handoff", { from: "coordinator", to: "researcher", round: round + 1 });
          emitDrEvent("dr_progress", { round: round + 1, agents: pending.length, phase: "researching" });
          const saveRoundProgress = (): void =>
            emitCheckpoint(round, {
              stage: "research_in_progress",
              coordinatorHandoff,
              roundStatuses: [...completedByIndex].map(([taskIndex, s]) => ({ taskIndex, status: s })),
            });
          const recordRoundStatus = (index: number, status: ResearchStatus): ResearchStatus => {
            completedByIndex.set(index, status);
            saveRoundProgress();
            return status;
          };
          // The round's tasks are settled: a run stopped before any researcher finishes resumes at the
          // researchers instead of running the coordinator (or the re-decomposition) again.
          if (!resumedRound) saveRoundProgress();

          // Constant for the round, so every researcher in it shares one system prompt.
          const researchDomainSources = domainSourcesInPlay(question, evidenceRegistry);
          // One agent's failure must not stop its siblings (stopOnError: false), but a service that is
          // down will fail every sibling too, so that one error aborts the round at once instead of
          // waiting for the survivors: in the 10-24 E2E four agents ran on for 15 minutes after three
          // had died, and the AggregateError at the end carried no message.
          const roundAbort = new AbortController();
          const roundSignal = signal != null ? AbortSignal.any([signal, roundAbort.signal]) : roundAbort.signal;
          const failedStatus = (task: ResearchTask, reason: string): ResearchStatus => ({
            subQuestion: task.subQuestion,
            papersIngested: 0,
            summary: `Agent failed: ${reason}`,
          });
          try {
            await pMap(
              pending,
              async (i, position) => {
                const task = tasks[i];
                if (task == null) throw new Error(`Research task ${i} is missing`);
                // Researchers launched in the same millisecond all miss the shared prefix: the cache is
                // written by the first request to finish prefill. A short stagger lets the first one warm it.
                // The wait ends on cancellation too: otherwise a stop just after the round starts waits
                // out the last stagger (15 s) and starts researchers after the user stopped the run.
                try {
                  const staggerMs = Math.min(position, drConfig.maxParallelAgents - 1) * RESEARCHER_START_STAGGER_MS;
                  await delay(staggerMs, undefined, { signal: roundSignal });
                } catch (err) {
                  // The user's cancellation propagates; a sibling's abort of the round is reported below.
                  if (!roundAbort.signal.aborted) throw err;
                }
                if (roundAbort.signal.aborted) return failedStatus(task, "round aborted before start");
                try {
                  const status = await runResearchAgent(
                    task,
                    drLlm.researcher,
                    {
                      libraryId,
                      queryId,
                      agentId: `agent-r${round + 1}-${i + 1}`,
                      write,
                      progress,
                      signal: roundSignal,
                      candidateCache,
                      userInteraction,
                      summarizer,
                      emitDrEvent,
                      userFilters: filters,
                      tracer,
                      evidenceRegistry,
                      searchLibraryCache,
                      domainEvidenceStore,
                    },
                    drConfig,
                    researchDomainSources,
                    coordinatorHandoff,
                    citedPapers,
                  );
                  return recordRoundStatus(i, status);
                } catch (err) {
                  // The user's cancellation and a service that is down propagate. Anything else, including
                  // a sibling's abort of this round, degrades to a failed status for this agent.
                  if (signal?.aborted === true) throw err;
                  if (err instanceof ServiceDownError) {
                    roundAbort.abort(err);
                    throw err;
                  }
                  log.warn(
                    { module: "DR" },
                    `Agent r${round + 1}-${i + 1} failed: ${err instanceof Error ? err.message : String(err)}`,
                  );
                  return recordRoundStatus(i, failedStatus(task, err instanceof Error ? err.message : "unknown error"));
                }
              },
              { concurrency: drConfig.maxParallelAgents, stopOnError: false },
            );
          } catch (err) {
            // p-map reports the round's errors as one AggregateError. Surface the cause.
            const errors = err instanceof AggregateError ? err.errors : [err];
            const down = errors.find((e): e is ServiceDownError => e instanceof ServiceDownError);
            throw down ?? (errors.length === 1 ? errors[0] : err);
          }
          const roundStatuses = tasks.map((task, index) => {
            const status = completedByIndex.get(index);
            if (status == null) throw new Error(`Research task ${index} "${task.subQuestion}" produced no status`);
            return status;
          });
          allStatuses = [...allStatuses, ...roundStatuses];
          emitCheckpoint(round, { stage: "research_done" });
        }

        // ④ Evaluator (skipped when the resumed checkpoint already holds this round's evaluation)
        const resumedEvaluation =
          resumedRound && (resumeFrom.stage === "evaluation_done" || resumeFrom.stage === "writing")
            ? resumeFrom.evaluation
            : null;
        emitDrEvent("dr_role_handoff", { from: "researcher", to: "evaluator", round: round + 1 });
        const evaluation =
          resumedEvaluation ??
          (await runEvaluator(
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
              domainEvidenceStore,
            },
            drConfig,
            evaluationDimensions,
            unresolvedClaimLedger,
          ));

        if (resumedEvaluation == null) {
          unresolvedClaimLedger = updateUnresolvedClaimLedger(unresolvedClaimLedger, evaluation, libraryId);
          emitCheckpoint(round, { stage: "evaluation_done", evaluation });
        }
        const unresolvedWork = groupVerificationWork(unresolvedClaimLedger);
        const hasBlockingSourceGap = unresolvedWork.some((work) => work.blocking);

        if ((evaluation.sufficient && !hasBlockingSourceGap) || round === drConfig.maxRounds - 1) {
          // ⑤ Writer — build structured handoff from Evaluator + Researcher outputs
          const handoff = buildWriterHandoff(
            question,
            allStatuses,
            evaluation,
            libraryId,
            domainEvidenceStore,
            unresolvedClaimLedger,
          );
          const writerResult = await runWriter(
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
              searchScope: "all",
              evidenceRegistry,
              searchLibraryCache,
              domainEvidenceStore,
            },
            drConfig,
            signal,
            resumedRound && resumeFrom.stage === "writing"
              ? { outline: resumeFrom.outline, sections: resumeFrom.sections, progress: resumeFrom.progress }
              : undefined,
            (draft) => emitCheckpoint(round, { stage: "writing", evaluation, ...draft }),
          );

          updateQueryAnswer(queryId, writerResult.text, writerResult.references);
          completeDrQuery(queryId, sumAgentCost(queryId));
          return;
        }

        // ⑤b Evaluator found gaps — auto-redecompose without user checkpoint
        // (Only one checkpoint exists: after Coordinator. All subsequent decisions are autonomous.)

        // ⑥ Re-decompose gaps + unverified claims
        emitDrEvent("dr_progress", { round: round + 1, phase: "re_decomposing", gaps: evaluation.gaps.length });
        tasks.length = 0;
        const gapTasks = await redecompose(
          question,
          allStatuses,
          evaluation,
          drLlm.coordinator,
          signal,
          unresolvedWork,
        );
        tasks.push(...mergeNextRoundTasks(gapTasks, unresolvedWork));

        // Update context for Round 2+ researchers: carry forward all findings + evaluator assessment
        coordinatorHandoff = buildRoundContext(allStatuses, evaluation, unresolvedClaimLedger);
      }
    } catch (err) {
      // Every page learns how the run ended as the reconnect replay says it, with whether a saved
      // stage lets it resume.
      const resumable = hasDrCheckpoint(queryId);
      if (err instanceof Error && (err.name === "AbortError" || (signal != null && signal.aborted))) {
        finalizeQueryAbort(queryId);
        write("status", { step: "cancelled", detail: "", reason: null, resumable });
        return;
      }
      if (err instanceof ServiceDownError) {
        const paperCount = getLibraryWorkCount(libraryId);
        const msg = `Critical service unavailable (${err.service}). Research aborted. ${paperCount} papers preserved in research library.`;
        setQueryError(queryId, msg);
        emitDrEvent("dr_critical_error", { service: err.service, message: msg, papersPreserved: paperCount });
        write("error", { message: msg, resumable });
        log.error({ module: "DR" }, msg);
        return;
      }
      // An AggregateError has an empty message. The row must still say what happened.
      const message = (err as Error).message || (err as Error).name || "Deep Research failed";
      setQueryError(queryId, message);
      write("error", { message, resumable });
      throw err;
    } finally {
      // Done, failed or cancelled, this stretch counts; a resume adds its own.
      addQueryDuration(queryId, (Date.now() - startedAt) / 1000);
      writeTraceFiles(queryId, tracer);
      userInteraction.clear();
      unregisterUserInteraction(queryId);
      releaseDrRunCounters(queryId);
    }
  }); // runWithLogContext
}

/**
 * Continue a failed run after its last completed stage: run the round's unfinished researchers when
 * it stopped mid-round (from the settled plan on, the coordinator never runs again), re-run the
 * Evaluator when research had finished, or go straight to the Writer when the evaluation had. The
 * same query keeps its events.
 */
export async function resumeDeepResearch(queryId: string, write: SseWriter, signal?: AbortSignal): Promise<void> {
  const source = getQueryStatus(queryId);
  if (source == null) throw new NotFoundError(`Query ${queryId} not found`);
  const row = getLastDrEvent(queryId, "dr_checkpoint");
  if (row == null) throw new BadRequestError("This run has no completed stage to resume from");
  const checkpoint = drCheckpointSchema.parse(JSON.parse(row.data));
  clearQueryError(queryId);
  return deepResearchExecute(
    queryId,
    source.question,
    checkpoint.filters,
    write,
    signal,
    undefined,
    checkpoint,
    source.mentions,
  );
}

/**
 * Why a run cannot be resumed now, or null when it can: a failed or cancelled run with a saved stage.
 * Checked before the resume starts: once it runs in the background, a refusal reaches no one.
 */
export function drResumeRefusal(queryId: string, run: { searchMode: string; status: string }): string | null {
  if (run.searchMode !== "deep_research") return "Only Deep Research runs can be resumed";
  if (isTaskRunning(queryId)) return "This run is still running";
  // A finished run's checkpoint is its last stage: resuming it would redo that stage and re-date the run.
  if (run.status !== "error" && run.status !== "cancelled") {
    return `Only a failed or cancelled run can be resumed; this one is ${run.status}`;
  }
  if (!hasDrCheckpoint(queryId)) return "This run has no completed stage to resume from";
  return null;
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
  verificationWork: VerificationWork[] = [],
): Promise<ResearchTask[]> {
  const sections = [
    `# Original Question\n${question}\n`,
    `# Completed Research\n`,
    ...existingStatuses.map((s) => `- ${s.subQuestion}: ${s.papersIngested} papers ingested. ${s.summary}`),
  ];
  if (evaluation.overallAssessment.length > 0) {
    sections.push(`\n# Evaluator Assessment\n${evaluation.overallAssessment}`);
  }
  if (verificationWork.length > 0) {
    sections.push(`\n# Verification Target Manifest`);
    for (const work of verificationWork) {
      const target = formatVerificationTarget(work.target);
      sections.push(
        `- ${work.id} [${work.blocking ? "BLOCKING" : "non-blocking"}] target=${target}`,
        ...work.claims.map((claim) => `  claim: ${claim}`),
        ...work.queries.map((query) => `  exactQuery: ${query}`),
      );
    }
  }
  sections.push(
    `\n# Identified Gaps\n`,
    ...evaluation.gaps.map((g) => `- ${g.subQuestion}: ${g.reason}`),
    `\n# Task`,
    `For each verification manifest target that a task genuinely covers, include its ID in that task's coversVerificationTargets array. Each target ID may be assigned to at most one task. Preserve the listed exactQuery strings in that task's searchQueries. Blocking targets must be covered; non-blocking targets may be omitted when they do not justify another agent. Do not create a second task for a target already covered by a broader gap task.`,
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
      if (parsed.success) {
        const declaredCounts = new Map<string, number>();
        for (const task of parsed.data.subQuestions) {
          for (const id of new Set(task.coversVerificationTargets ?? [])) {
            declaredCounts.set(id, (declaredCounts.get(id) ?? 0) + 1);
          }
        }
        const invalidBlockingTargets = verificationWork.filter(
          (work) => work.blocking && declaredCounts.get(work.id) !== 1,
        );
        const duplicateTargets = [...declaredCounts.entries()].filter(([, count]) => count > 1);
        if (invalidBlockingTargets.length === 0 && duplicateTargets.length === 0) {
          return parsed.data.subQuestions;
        }
        log.warn(
          { module: "DR" },
          `Redecompose rejected: blocking target coverage invalid (${invalidBlockingTargets.map((work) => work.id).join(", ") || "none"}); duplicate target IDs (${duplicateTargets.map(([id]) => id).join(", ") || "none"})`,
        );
      }
      if (!parsed.success) {
        log.warn(
          { module: "DR" },
          `Redecompose tool call schema validation failed: ${parsed.error.message.slice(0, 100)}`,
        );
      }
    }
  } catch (err) {
    log.warn({ module: "DR" }, `Redecompose failed: ${(err as Error).message.slice(0, 100)}`);
  }

  // Fallback: create tasks from evaluation gaps directly
  log.warn({ module: "DR" }, "Redecompose using gap-based fallback tasks");
  return evaluation.gaps.map((gap) => {
    const coversVerificationTargets = verificationWork
      .filter((work) => {
        const workTarget = work.target;
        return (
          workTarget != null && (gap.verificationTargets ?? []).some((target) => targetsOverlap(workTarget, target))
        );
      })
      .map((work) => work.id);
    return researchTaskSchema.parse({
      subQuestion: gap.subQuestion,
      searchQueries: [gap.subQuestion],
      coversVerificationTargets: coversVerificationTargets.length > 0 ? coversVerificationTargets : undefined,
    });
  });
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
  /** The plan checkpoint's sub-questions, for the page to word the checkpoint in its language. */
  plan: string[];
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
    checkpoint: RESEARCH_PLAN_CHECKPOINT,
    subQuestions: opts.plan,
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
