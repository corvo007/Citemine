import { runWithLogContext, log } from "@/Lib/Logger";
import { ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import { errorText } from "@/Lib/Errors/ErrorContext";
import pMap from "p-map";
import { setTimeout as delay } from "node:timers/promises";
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
import { apiErrorCode, BadRequestError, InternalError, NotFoundError } from "@/Lib/Errors/ApiError";
import { AbortError } from "@/Lib/Pipeline/PipelineContext";
import { classifyResearchPlanDecision } from "@/Lib/Query/ResearchPlanDecision";
import { getLibraryWorkCount } from "@/Services/Library/CorpusStats";
import type { PaperMention, RetrieveResult } from "@/Types/Library";
import { formatCitedPapers } from "@/Lib/Query/PaperMentions";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { runResearchAgent } from "./ResearchAgent";
import { runEvaluator } from "./Evaluator";
import { runWriter } from "./Writer";
import { recallCoCitedWorks } from "./CoCitedRecall";
import { drCheckpointSchema, type DrCheckpoint, type DrCheckpointPayload } from "@/Types/DrCheckpoints";
import {
  type ResearchStatus,
  type ResearchTask,
  type DrEvidenceItem,
  type UnverifiedClaim,
} from "@/Types/DeepResearch";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { isTaskRunning } from "@/Lib/Pipeline/TaskRegistry";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { QueryFilters } from "@/Types/Query";
import { CandidateCache } from "./CandidateCache";
import { UserInteractionRegistry } from "./UserInteraction";
import { createDrEventEmitter, releaseDrRunCounters, sumAgentCost } from "./DrEventRepository";
import { hasDrCheckpoint, loadDrCheckpoint, saveDrCheckpoint } from "./RunEvidenceRepository";
import type { LlmProvider } from "@/Types/Settings";
import { RESEARCH_PLAN_OPTIONS } from "@/Types/ResearchPlan";
import { isTracingRecorded, createTracer, nullTracer, finishTrace, PID } from "@/Lib/Pipeline/Tracer";
import { DomainEvidenceStore } from "./DomainEvidenceStore";
import { domainSourcesInPlay } from "./SourceActivity";
import {
  registerUserInteraction,
  askUserCheckpoint,
  unregisterUserInteraction,
} from "@/Services/Query/DeepResearch/UserCheckpoint";
import { runCoordinator } from "@/Services/Query/DeepResearch/Coordinator";
import { redecompose } from "@/Services/Query/DeepResearch/Redecompose";
import { updateUnresolvedClaimLedger, groupVerificationWork } from "@/Services/Query/DeepResearch/VerificationLedger";
import {
  buildWriterHandoff,
  mergeNextRoundTasks,
  buildRoundContext,
} from "@/Services/Query/DeepResearch/RoundPlanning";

/** Head start for researcher 0 to warm the shared prefix cache, plus light sibling spacing to avoid burst spikes. */
const RESEARCHER_CACHE_WARM_MS = 3000;
const RESEARCHER_SIBLING_SPACING_MS = 400;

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
    const startedAt = Date.now();
    const settings = getSettings();
    const drLlm = overrides?.deepResearchLlm ?? settings.llm.deepResearch;
    const summarizer = overrides?.summarizer ?? settings.llm.summarizer;
    const drConfig = settings.deepResearch;

    updateQueryStatus(queryId, "searching");

    const candidateCache = new CandidateCache();
    const emitDrEvent = createDrEventEmitter(queryId, write);
    const userInteraction = new UserInteractionRegistry((interactionId, outcome) => {
      emitDrEvent("dr_ask_user_resolved", { interactionId, outcome });
    });
    const progress = createProgressReporter({ sseWriter: write, sseLevel: "paper" });
    const tracer = isTracingRecorded() ? createTracer(queryId) : nullTracer;
    registerUserInteraction(queryId, userInteraction);
    const evidenceRegistry = new Map<string, DrEvidenceItem>();
    const searchLibraryCache = new Map<string, RetrieveResult[]>();
    const domainEvidenceStore = new DomainEvidenceStore();

    let libraryId: string | undefined;
    try {
      preflightCheck(settings, "deep_research");
      prewarmOcr(); // the researchers ingest papers: the PDF extractor loads its models meanwhile

      const citedPapers = resolvePaperMentions(mentions, "skip");
      const plannedQuestion =
        citedPapers.length > 0
          ? `${question}\n\nPapers the user cited (written as @ in the question), which research reads first:\n${formatCitedPapers(citedPapers)}`
          : question;

      const { library: researchLibrary, created: libraryCreated } = prepareResearchLibrary(
        queryId,
        question,
        resumeFrom?.libraryId,
      );
      const runLibraryId = researchLibrary.id;
      libraryId = runLibraryId;
      // ① Create research library (a resume whose collection was deleted gets a new one)
      if (libraryCreated) {
        emitDrEvent("dr_library_created", { libraryId: runLibraryId, displayName: researchLibrary.displayName });
      }
      const allLibraryIds = listLibraries().map((l) => l.id);
      let tasks: ResearchTask[];
      let coordinatorHandoff: string;
      let roundContext: string;
      let evaluationDimensions: ResearchTask[];
      let allStatuses: ResearchStatus[] = [];
      let unresolvedClaimLedger: UnverifiedClaim[] = [];
      if (resumeFrom != null) {
        tasks = [...resumeFrom.tasks];
        coordinatorHandoff = resumeFrom.coordinatorHandoff ?? "";
        roundContext =
          resumeFrom.stage === "research_in_progress"
            ? (resumeFrom.roundContext ?? resumeFrom.coordinatorHandoff ?? "")
            : "";
        evaluationDimensions = resumeFrom.evaluationDimensions;
        allStatuses = resumeFrom.statuses;
        unresolvedClaimLedger = resumeFrom.unresolvedClaims;
        const restoredDomain = domainEvidenceStore.restoreReportReferences(resumeFrom.domainEvidence);
        if (restoredDomain.dropped > 0) {
          log.warn(
            { module: "DR" },
            `Checkpoint resume dropped ${restoredDomain.dropped}/${resumeFrom.domainEvidence.length} frozen domain evidence record(s) (restored ${restoredDomain.total}); sections citing dropped records may need re-verification`,
          );
        }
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
                ? "final_abstract"
                : writerProgress?.reviewFeedback != null
                  ? "revising"
                  : writerProgress?.boxesInserted === true || writerProgress?.draftAvailability != null
                    ? "reviewing"
                    : resumeFrom.stage;
        emitDrEvent("dr_progress", { phase: "resumed", stage, round: resumeFrom.round + 1 });
      } else {
        // ② Coordinator: warm-up + decompose
        ({ tasks, coordinatorHandoff } = await runCoordinator(
          plannedQuestion,
          runLibraryId,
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
        roundContext = coordinatorHandoff;
        emitDrEvent("dr_decomposed", { subQuestions: tasks.map((t) => t.subQuestion), revisedByUser: false });

        // ② Checkpoint: let user review decomposition before committing resources
        const checkpointOutcome = await askUserCheckpoint(userInteraction, emitDrEvent, signal, {
          header: "Research Plan",
          question: `I'll investigate these ${tasks.length} sub-questions:\n${tasks.map((t, i) => `${i + 1}. ${t.subQuestion}`).join("\n")}\n\nWould you like to adjust?`,
          options: [RESEARCH_PLAN_OPTIONS.proceed, RESEARCH_PLAN_OPTIONS.modify],
          timeoutMs: 60_000,
          plan: tasks.map((t) => t.subQuestion),
        });
        const planDecision = classifyResearchPlanDecision(checkpointOutcome);
        if (planDecision.kind === "timeout") {
          log.info({ module: "DR" }, "Research plan checkpoint timed out; proceeding with original plan");
        } else if (planDecision.kind === "proceed") {
          if (planDecision.emptyModify) {
            log.warn({ module: "DR" }, "User chose to modify research plan without feedback; proceeding as planned");
          }
        } else {
          log.info({ module: "DR" }, `User modified decomposition: ${planDecision.feedback.slice(0, 200)}`);
          const proposedPlan = tasks.map((t, i) => `${i + 1}. ${t.subQuestion}`).join("\n");
          const userGuidedTasks = await redecompose(
            `${plannedQuestion}\n\nCurrent proposed research plan:\n${proposedPlan}\n\nUser feedback on research plan: ${planDecision.feedback}`,
            [],
            { sufficient: false, coverage: {}, gaps: [], conflicts: [], overallAssessment: "" },
            drLlm.coordinator,
            signal,
          );
          if (userGuidedTasks.length > 0) {
            tasks.length = 0;
            tasks.push(...userGuidedTasks);
            emitDrEvent("dr_decomposed", { subQuestions: tasks.map((t) => t.subQuestion), revisedByUser: true });
          } else {
            log.warn({ module: "DR" }, "User-guided redecomposition returned no tasks; keeping original plan");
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
          libraryId: runLibraryId,
          filters,
          round,
          tasks,
          evaluationDimensions,
          statuses: allStatuses,
          unresolvedClaims: unresolvedClaimLedger,
          domainEvidence: domainEvidenceStore.list(),
          sourceActivity: domainEvidenceStore.activity.list(),
          paperSearches: domainEvidenceStore.activity.listPaperSearches(),
          ...(coordinatorHandoff.length > 0 ? { coordinatorHandoff } : {}),
        };
        // Database only: the client never needs it.
        saveDrCheckpoint(queryId, drCheckpointSchema.parse({ ...base, ...payload }));
      };

      const effectiveMaxRounds =
        resumeFrom != null ? Math.max(drConfig.maxRounds, resumeFrom.round + 1) : drConfig.maxRounds;
      if (resumeFrom != null && effectiveMaxRounds > drConfig.maxRounds) {
        log.warn(
          { module: "DR" },
          `Resumed round ${resumeFrom.round + 1} exceeds configured maxRounds (${drConfig.maxRounds}); allowing resumed round to finish as final round`,
        );
      }

      const isAborted = (): boolean => signal?.aborted === true;

      for (let round = resumeFrom?.round ?? 0; round < effectiveMaxRounds; round++) {
        if (isAborted()) throw new AbortError();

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
              ...(roundContext !== coordinatorHandoff ? { roundContext } : {}),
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
                  const slot = Math.min(position, drConfig.maxParallelAgents - 1);
                  const staggerMs =
                    slot === 0 ? 0 : RESEARCHER_CACHE_WARM_MS + (slot - 1) * RESEARCHER_SIBLING_SPACING_MS;
                  if (staggerMs > 0) await delay(staggerMs, undefined, { signal: roundSignal });
                } catch (err) {
                  // The user's cancellation propagates; a sibling's abort of the round is reported below.
                  if (!roundAbort.signal.aborted) throw err;
                }
                if (roundAbort.signal.aborted) return failedStatus(task, "round aborted before start");
                const agentId = `agent-r${round + 1}-${i + 1}`;
                try {
                  const status = await runResearchAgent(
                    task,
                    drLlm.researcher,
                    {
                      libraryId: runLibraryId,
                      queryId,
                      agentId,
                      write,
                      progress,
                      signal: roundSignal,
                      searchScope: "all",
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
                    roundContext,
                    citedPapers,
                  );
                  if (roundAbort.signal.aborted) return status;
                  return recordRoundStatus(i, status);
                } catch (err) {
                  // The user's cancellation and a service that is down propagate. A sibling cut short
                  // by roundAbort must stay unfinished in the checkpoint so resume re-runs it.
                  if (signal?.aborted === true) throw err;
                  if (err instanceof ServiceDownError) {
                    roundAbort.abort(err);
                    throw err;
                  }
                  const reason = err instanceof Error ? err.message || err.name : String(err);
                  if (roundAbort.signal.aborted) return failedStatus(task, reason);
                  log.warn({ module: "DR" }, `Agent ${agentId} failed: ${reason}`);
                  emitDrEvent("dr_agent_failed", { agentId, error: reason });
                  return recordRoundStatus(i, failedStatus(task, reason));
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
          if (isAborted()) throw new AbortError();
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
            plannedQuestion,
            allStatuses,
            drLlm.evaluator,
            {
              libraryId: runLibraryId,
              queryId,
              agentId: "evaluator",
              write,
              progress,
              signal,
              searchScope: "all",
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
            question,
          ));

        if (resumedEvaluation == null) {
          unresolvedClaimLedger = updateUnresolvedClaimLedger(
            unresolvedClaimLedger,
            evaluation,
            runLibraryId,
            evidenceRegistry,
          );
          emitCheckpoint(round, { stage: "evaluation_done", evaluation });
        }
        const unresolvedWork = groupVerificationWork(unresolvedClaimLedger);
        const hasBlockingSourceGap = unresolvedWork.some((work) => work.blocking);

        if (
          (resumedRound && resumeFrom.stage === "writing") ||
          (evaluation.sufficient && !hasBlockingSourceGap) ||
          round === effectiveMaxRounds - 1
        ) {
          // ⑤a Works the library's papers cite most that the researchers never reached: in the library
          // before the outline lists it. A run resumed in the writing stage did this before it began.
          if (!(resumedRound && resumeFrom.stage === "writing")) {
            await recallCoCitedWorks({
              libraryId: runLibraryId,
              emit: emitDrEvent,
              searchLibraryCache,
              tracer,
              signal,
            });
          }
          // ⑤ Writer — build structured handoff from Evaluator + Researcher outputs
          const handoff = buildWriterHandoff(
            plannedQuestion,
            allStatuses,
            evaluation,
            runLibraryId,
            domainEvidenceStore,
            unresolvedClaimLedger,
            coordinatorHandoff,
          );
          const writerResult = await runWriter(
            plannedQuestion,
            handoff,
            drLlm.writer,
            {
              libraryId: runLibraryId,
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
            question,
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
          plannedQuestion,
          allStatuses,
          evaluation,
          drLlm.coordinator,
          signal,
          unresolvedWork,
        );
        tasks.push(...mergeNextRoundTasks(gapTasks, unresolvedWork));

        // Update context for Round 2+ researchers: carry forward all findings + evaluator assessment
        // while preserving initial coordinatorHandoff for the Writer.
        roundContext = buildRoundContext(allStatuses, evaluation, unresolvedClaimLedger);
      }
      throw new InternalError(
        `Deep Research loop exited without completing (round=${resumeFrom?.round ?? 0}, effectiveMaxRounds=${effectiveMaxRounds})`,
      );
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
        const paperCount = libraryId != null ? getLibraryWorkCount(libraryId) : 0;
        // The provider's own reply stays in the message: it is what tells the user what to fix.
        const msg = `${err.message}. Research aborted; ${paperCount} papers preserved in the research library.`;
        setQueryError(queryId, msg, err.code);
        emitDrEvent("dr_critical_error", { service: err.service, message: msg, papersPreserved: paperCount });
        write("error", { message: msg, resumable, code: err.code });
        log.error({ module: "DR" }, msg);
        return;
      }
      // An AggregateError has an empty message. The row must still say what happened.
      const message = errorText(err) || "Deep Research failed";
      const code = apiErrorCode(err);
      setQueryError(queryId, message, code);
      write("error", { message, resumable, ...(code != null ? { code } : {}) });
      throw err;
    } finally {
      // Done, failed or cancelled, this stretch counts; a resume adds its own.
      addQueryDuration(queryId, (Date.now() - startedAt) / 1000);
      finishTrace(queryId, tracer);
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
  const checkpoint = loadDrCheckpoint(queryId);
  if (checkpoint == null) throw new BadRequestError("This run has no completed stage to resume from");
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
