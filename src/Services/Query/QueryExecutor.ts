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
import { getLibraryWorkCount, getLanguageDistribution } from "@/Services/Library/PaperRepository";
import { planQuery } from "@/Services/Query/QueryPlanner";
import {
  localRetrieval,
  ftsSearch,
  ftsEntitySearch,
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
import { getSettings, isReindexRequired } from "@/Services/Settings";
import { preflightCheck } from "@/Services/Preflight";
import { ServiceUnavailableError } from "@/Lib/ApiError";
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

      // Block queries if embedding model changed and corpus needs re-indexing
      if (isReindexRequired()) {
        throw new ServiceUnavailableError(
          "Embedding model changed — re-index required before querying. " +
            "Existing vectors are incompatible with the new model. " +
            "Run re-indexing to rebuild embeddings (text is cached, no re-OCR needed).",
        );
      }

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
          // Early FTS runs without coreEntities (plan not available yet) — uses pure OR.
          // This is acceptable: expanded FTS with AND/OR runs after planning, and early FTS
          // is just an optimization to overlap retrieval with the planner LLM call.
          earlyFts = ftsSearch([question], limit, libraryId);
        } catch (err) {
          log.warn({ module: "Retrieval" }, `Early FTS failed: ${(err as Error).message}`);
          notifyDegradation("Early FTS search failed, using ANN-only results");
        }
      }

      const libraryLanguages = getLanguageDistribution(libraryId);
      const plan = await planQuery(question, settings.llm.planner, signal, libraryLanguages);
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
          Promise.resolve(ftsSearch(expandedFtsQueries, limit, libraryId, plan.coreEntities)),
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

        // Entity-only FTS: separate retrieval path for cross-language recall.
        // Searches both English coreEntities and nativeCoreEntities (if available)
        // to handle papers with either English or native-language title prefixes.
        if (plan.coreEntities != null && plan.coreEntities.length > 0) {
          const allEntities = [...plan.coreEntities, ...(plan.nativeCoreEntities ?? [])];
          const entityFts = ftsEntitySearch(allEntities, limit, libraryId);
          if (entityFts.length > 0) {
            lists.push(entityFts);
            weights.push(ftsWeight);
          }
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

      // Record RRF rank for each candidate BEFORE reranking — used for position-aware blending
      const rrfRankMap = new Map<string, number>();
      for (const [i, c] of diverseCandidates.entries()) {
        rrfRankMap.set(c.objectId, i + 1);
      }

      ctx.progress.stage("reranking", "start", `Reranking ${diverseCandidates.length} candidates`);
      progress.step = "reranking";
      ctx.startTimer("reranking");
      let reranked: CandidateEvidence[];
      try {
        reranked = await rerank(question, diverseCandidates, signal);
      } catch (err) {
        // Reranker is optional — degrade to RRF-only ranking when unavailable
        if (err instanceof Error && err.name === "AbortError") throw err;
        const msg = err instanceof Error ? err.message : String(err);
        const cause =
          err instanceof Error && err.cause != null ? ` (${(err.cause as Error).message ?? err.cause})` : "";
        log.warn({ module: "Reranker" }, `Reranker unavailable, using RRF-only ranking: ${msg}${cause}`);
        notifyDegradation("Reranker unavailable, results ranked by retrieval score only");
        reranked = diverseCandidates;
      }
      ctx.stopTimer("reranking");
      progress.timings = ctx.getTimings();

      // ④ Position-aware blending: mix normalized RRF score with reranker score
      // based on the candidate's pre-reranker position. Top RRF positions trust
      // retrieval more (BM25 IDF signal preserved), tail trusts reranker more.
      // Truncation to topN happens here (moved from reranker — reranker now scores only).
      const topK = blendAndSort(reranked, rrfRankMap, settings.reranker.topN);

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

/**
 * Position-aware score blending with min-max RRF normalization.
 *
 * Previous approach used saturation normalization x/(1+x) which mapped
 * RRF scores (~0.01-0.16) to ~0.01-0.14, making them negligible vs
 * reranker scores (0-1). This caused the reranker to completely dominate,
 * eliminating cross-language results that had top RRF ranks but low
 * reranker scores (Chinese content for English queries).
 *
 * Fix: min-max normalize RRF scores to [0,1] within the candidate set,
 * so RRF signal competes fairly with reranker signal.
 *
 * Blending weights by pre-reranker RRF rank:
 * - RRF rank 1-5:  60% normalized RRF + 40% reranker (trust retrieval signal)
 * - RRF rank 6-15: 40/60
 * - RRF rank 16+:  20% RRF + 80% reranker (trust reranker for tail)
 */
function blendAndSort(
  candidates: CandidateEvidence[],
  rrfRankMap: Map<string, number>,
  topN: number,
): CandidateEvidence[] {
  if (candidates.length === 0) return candidates;

  // Min-max normalize RRF scores to [0,1]
  let minRrf = Infinity;
  let maxRrf = -Infinity;
  for (const c of candidates) {
    if (c.rrfScore < minRrf) minRrf = c.rrfScore;
    if (c.rrfScore > maxRrf) maxRrf = c.rrfScore;
  }
  const rrfRange = maxRrf - minRrf;

  const total = candidates.length;
  const scored = candidates.map((c) => {
    if (c.rerankScore == null) return { c, score: c.rrfScore };

    const rrfRank = rrfRankMap.get(c.objectId) ?? total;
    const normRrf = rrfRange > 0 ? (c.rrfScore - minRrf) / rrfRange : 0.5;

    let rrfWeight: number;
    if (rrfRank <= 5) rrfWeight = 0.6;
    else if (rrfRank <= 15) rrfWeight = 0.4;
    else rrfWeight = 0.2;

    return { c, score: rrfWeight * normRrf + (1 - rrfWeight) * c.rerankScore };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topN).map((s) => s.c);
}
