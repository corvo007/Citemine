import { AbortError, createPipelineContext } from "@/Lib/PipelineContext";
import { runWithLogContext, log } from "@/Lib/Logger";
import {
  updateQueryStatus,
  insertQueryFilters,
  updateQueryAnswer,
  finalizeQuery,
  finalizeQueryAbort,
  setQueryError,
} from "@/Services/Query/QueryRepository";
import { getLibraryWorkCount } from "@/Services/Library/PaperRepository";
import { planQuery } from "@/Services/Query/QueryPlanner";
import {
  localRetrieval,
  ftsSearch,
  annSearch,
  fillContent,
  filterShortChunks,
  applyFiltersWithRelaxation,
} from "@/Services/Query/LocalRetrieval";
import { rrfFuse } from "@/Lib/RRF";
import { rerank } from "@/Services/Query/Reranker";
import { fuseCandidates } from "@/Lib/CandidateFusion";
import { onlineSearch } from "@/Services/Online/OnlineSearch";
import { loadDocMetadata, persistAndStreamEvidence } from "@/Services/Query/EvidenceBuilder";
import { streamChat } from "@/Providers/LLM";
import { buildSystemPrompt, buildUserPrompt, type SearchContext } from "@/Services/Query/AnswerPrompt";
import { getSettings } from "@/Services/Settings";
import { preflightCheck } from "@/Services/Preflight";
import type { CandidateEvidence, MetadataFallback, QueryFilters, QueryProgress } from "@/Types/Query";
import { queryFiltersSchema } from "@/Types/Query";
import type { SseWriter } from "@/Lib/SSE";

/** Execute a local-mode query (Phase 5 extends to online/hybrid) */
export async function executeQuery(
  queryId: string,
  question: string,
  searchMode: "local" | "online" | "hybrid",
  filters: QueryFilters | undefined,
  customPrompt: string | undefined,
  write: SseWriter,
  libraryId: string,
  signal?: AbortSignal,
  listOnly?: boolean,
): Promise<void> {
  return runWithLogContext({ queryId, libraryId }, async () => {
    const startedAt = Date.now();
    const timings: Record<string, number> = {};

    // progress is initialized outside try so the catch can always update it
    const progress: QueryProgress = {
      queryId,
      status: "searching",
      step: "init",
      startedAt,
      timings,
    };
    try {
      // Snapshot settings once — entire pipeline sees the same config
      const settings = getSettings();

      // Preflight: fail fast if required providers are missing/disabled
      preflightCheck(settings, searchMode, { listOnly });

      const ctx = createPipelineContext({ queryId, libraryId, settings, write, signal });

      // Persist query record (status=searching) — row already exists with status "queued" from route
      updateQueryStatus(queryId, "searching");

      if (filters !== undefined) {
        insertQueryFilters(queryId, filters);
      }

      // ① Planning + Early Retrieval (overlapped)
      // Start FTS+ANN with original question immediately while LLM generates rewrites
      ctx.checkAbort();
      ctx.progress.stage("planning", "start", "Analyzing question");
      ctx.startTimer("planning");
      const { retrieval: retrievalConfig } = settings;
      const limit = retrievalConfig.maxCandidates;

      const notifyDegradation = (msg: string): void => {
        ctx.updateStep("degradation", msg);
      };

      // Launch early retrieval during planning (local/hybrid only)
      let earlyAnnPromise: Promise<CandidateEvidence[]> | null = null;
      let earlyFts: CandidateEvidence[] = [];
      if (searchMode !== "online") {
        earlyAnnPromise = annSearch([question], limit, libraryId, signal).catch((err) => {
          // Abort → return empty silently. This promise floats until awaited at ②;
          // re-throwing here would create an unhandled rejection if the await
          // hasn't been reached yet (e.g. planQuery is still in-flight).
          // The abort will be detected by ctx.checkAbort() before results are used.
          if (signal != null && signal.aborted) return [] as CandidateEvidence[];
          log.warn({ module: "Retrieval" }, `Early ANN failed: ${(err as Error).message}`);
          notifyDegradation(`Early ANN search failed, using FTS-only results`);
          return [] as CandidateEvidence[];
        });
        try {
          earlyFts = ftsSearch([question], limit, libraryId);
        } catch (err) {
          log.warn({ module: "Retrieval" }, `Early FTS failed: ${(err as Error).message}`);
          notifyDegradation("Early FTS search failed, using ANN-only results");
        }
      }

      const plan = await planQuery(question, settings.llm.planner, signal);
      ctx.stopTimer("planning");
      progress.timings = ctx.getTimings();

      // Merge user-specified filters with planner-suggested filters (stricter wins)
      const mergedFilters = mergeFilters(filters, plan.suggestedFilters);

      // ② Expanded Retrieval + merge with early results
      let localCandidates: CandidateEvidence[] = [];
      if (searchMode !== "online") {
        ctx.checkAbort();
        ctx.progress.stage("retrieval", "start", "Searching local library");
        progress.step = "retrieval";
        ctx.startTimer("retrieval");

        const earlyAnn = earlyAnnPromise !== null ? await earlyAnnPromise : [];
        ctx.checkAbort();
        const expandedFtsQueries = [...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])];
        const expandedAnnQueries = [...plan.rewrites, ...(plan.nativeRewrites ?? [])];
        const [expandedFtsResult, expandedAnnResult] = await Promise.allSettled([
          Promise.resolve(ftsSearch(expandedFtsQueries, limit, libraryId)),
          annSearch(expandedAnnQueries, limit, libraryId, signal),
        ]);

        const { ftsWeight, annWeight } = retrievalConfig;
        const lists: CandidateEvidence[][] = [earlyFts, earlyAnn];
        const weights: number[] = [ftsWeight, annWeight];
        if (expandedFtsResult.status === "fulfilled") {
          lists.push(expandedFtsResult.value);
          weights.push(ftsWeight);
        }
        if (expandedAnnResult.status === "fulfilled") {
          lists.push(expandedAnnResult.value);
          weights.push(annWeight);
        } else {
          log.warn({ module: "Retrieval" }, `Expanded ANN failed: ${expandedAnnResult.reason}`);
        }

        const fused = rrfFuse(lists, retrievalConfig.rrfK, weights);
        await fillContent(fused);
        const withContent = filterShortChunks(fused);
        localCandidates =
          mergedFilters !== undefined
            ? applyFiltersWithRelaxation(withContent, mergedFilters, notifyDegradation)
            : withContent;
        ctx.stopTimer("retrieval");
        progress.timings = ctx.getTimings();
      }

      // ②b Online Search — search + download + ingest new papers
      let metadataFallbacks: MetadataFallback[] = [];
      if (searchMode === "online" || searchMode === "hybrid") {
        ctx.checkAbort();
        ctx.progress.stage("online_search", "start", "Searching online databases");
        progress.step = "online_search";
        ctx.startTimer("online_search");
        const onlineResult = await onlineSearch(plan, mergedFilters, write, libraryId, signal, settings.onlineSearch);
        metadataFallbacks = onlineResult.metadataFallbacks;
        ctx.stopTimer("online_search");
        progress.timings = ctx.getTimings();

        // Re-retrieve from corpus (includes both previously ingested and newly added papers)
        ctx.progress.stage("retrieval", "progress", "Re-searching expanded library");
        ctx.startTimer("retrieval_expanded");
        const expandedCandidates = await localRetrieval(plan, {
          filters: mergedFilters,
          onDegradation: notifyDegradation,
          libraryIds: [libraryId],
          retrievalConfig: settings.retrieval,
          signal,
        });
        ctx.stopTimer("retrieval_expanded");
        progress.timings = ctx.getTimings();
        localCandidates = expandedCandidates;
      }

      // Early stop: no evidence found after all retrieval + filter relaxation
      if (localCandidates.length === 0) {
        if (listOnly !== true) {
          const noResultMsg =
            searchMode === "local"
              ? "No relevant evidence found in this library. Try adding papers or switching to online search."
              : "No relevant evidence found from any source. Try broadening your question or adjusting filters.";
          write("answer_delta", { text: noResultMsg });
          write("answer", { text: noResultMsg });
          updateQueryAnswer(queryId, noResultMsg);
        }
        const finalTimings = ctx.getTimings();
        finalTimings["total"] = Date.now() - startedAt;
        finalizeQuery(queryId, { status: "done", timings: finalTimings, candidateTrace: [] });
        return;
      }

      // ③ Dedup + diversity cap BEFORE reranking — reduces reranker input and
      // prevents one paper from dominating top-K slots
      ctx.checkAbort();
      const diverseCandidates = fuseCandidates(localCandidates);
      ctx.progress.stage("reranking", "start", `Reranking ${diverseCandidates.length} candidates`);
      progress.step = "reranking";
      ctx.startTimer("reranking");
      const topK = await rerank(question, diverseCandidates, signal);
      ctx.stopTimer("reranking");
      progress.timings = ctx.getTimings();

      // ⑤ Build evidence + SSE push
      ctx.progress.stage("evidence", "start", "Building evidence");
      progress.step = "evidence";

      const docMeta = loadDocMetadata(topK);
      const MIN_KEYWORD_SCORE = 3;
      const MAX_QUALITY_TIER = 2;
      const worthyFallbacks = metadataFallbacks.filter(
        (fb) => fb.keywordScore >= MIN_KEYWORD_SCORE || (fb.qualityTier != null && fb.qualityTier <= MAX_QUALITY_TIER),
      );
      persistAndStreamEvidence(queryId, topK, docMeta, worthyFallbacks, write);

      // ⑥ Answer generation (streaming) — skip in list-only mode
      if (listOnly !== true) {
        ctx.checkAbort();
        ctx.progress.stage("answering", "start", "Generating answer");
        progress.step = "answering";
        progress.status = "answering";
        updateQueryStatus(queryId, "answering");

        ctx.startTimer("answering");
        const systemPrompt = buildSystemPrompt(customPrompt);
        const searchContext: SearchContext = {
          searchMode,
          filters: mergedFilters,
          localPaperCount: getLibraryWorkCount(libraryId),
        };
        const userPrompt = buildUserPrompt(topK, plan, docMeta, worthyFallbacks, searchContext);

        let fullAnswer = "";
        let lastAnswerPersistLen = 0;
        const ANSWER_PERSIST_INTERVAL = 2000; // chars — persist partial answer for reconnection (not for live display)
        // Compose client abort signal with a server-side answer timeout (5 min watchdog).
        // Prevents query from staying in "answering" forever if LLM stream stalls.
        const ANSWER_TIMEOUT_MS = 5 * 60 * 1000;
        const answerSignal =
          signal != null
            ? AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)])
            : AbortSignal.timeout(ANSWER_TIMEOUT_MS);
        for await (const delta of streamChat(systemPrompt, userPrompt, settings.llm.answer, answerSignal)) {
          fullAnswer += delta;
          write("answer_delta", { text: delta });
          // Periodically persist partial answer so reconnecting clients see progress
          if (fullAnswer.length - lastAnswerPersistLen >= ANSWER_PERSIST_INTERVAL) {
            updateQueryAnswer(queryId, fullAnswer);
            lastAnswerPersistLen = fullAnswer.length;
          }
        }
        ctx.stopTimer("answering");
        progress.timings = ctx.getTimings();

        // If stream ended because of abort (not natural completion), don't persist truncated answer
        ctx.checkAbort();

        write("answer", { text: fullAnswer });
        updateQueryAnswer(queryId, fullAnswer);
      }

      // Finalize
      const finalTimings = ctx.getTimings();
      finalTimings["total"] = Date.now() - startedAt;
      finalizeQuery(queryId, {
        status: "done",
        timings: finalTimings,
        candidateTrace: topK.map((c) => ({
          objectId: c.objectId,
          strategy: c.strategy,
          rrfScore: c.rrfScore,
          rerankScore: c.rerankScore ?? 0,
        })),
      });
      progress.timings = finalTimings;

      progress.status = "done";
    } catch (err) {
      if (err instanceof AbortError || (signal != null && signal.aborted)) {
        finalizeQueryAbort(queryId);
        progress.status = "cancelled";
        return; // don't re-throw — SSE handler will close cleanly
      }
      const message = err instanceof Error ? err.message : "Unknown error";
      setQueryError(queryId, message);
      progress.status = "error";
      throw err; // Let SSE handler send error event
    }
  }); // runWithLogContext
}

/** Merge user-specified filters with planner-suggested filters. Stricter value wins. */
function mergeFilters(user: QueryFilters | undefined, suggested: QueryFilters | undefined): QueryFilters | undefined {
  if (suggested === undefined) return user;
  if (user === undefined) return suggested;

  return queryFiltersSchema.parse({
    minYear: max(user.minYear, suggested.minYear),
    maxYear: min(user.maxYear, suggested.maxYear),
    minCitationCount: max(user.minCitationCount, suggested.minCitationCount),
    minSourceQuality: min(user.minSourceQuality, suggested.minSourceQuality), // lower tier = stricter
    minImpactFactor: max(user.minImpactFactor, suggested.minImpactFactor),
    maxSciQuartile: stricterQuartile(user.maxSciQuartile, suggested.maxSciQuartile),
    excludeWarned: user.excludeWarned === true || suggested.excludeWarned === true,
    excludeRetracted: user.excludeRetracted === true || suggested.excludeRetracted === true,
  });
}

function max(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

function min(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function stricterQuartile(
  a: "Q1" | "Q2" | "Q3" | "Q4" | undefined,
  b: "Q1" | "Q2" | "Q3" | "Q4" | undefined,
): "Q1" | "Q2" | "Q3" | "Q4" | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a <= b ? a : b; // "Q1" < "Q2" lexically, and stricter
}
