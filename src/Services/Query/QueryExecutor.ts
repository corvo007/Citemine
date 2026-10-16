import { AbortError, createPipelineContext } from "@/Lib/Pipeline/PipelineContext";
import { ConflictError } from "@/Lib/ApiError";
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
import { localRetrieval, fillContent, applyFiltersWithRelaxation } from "@/Services/Query/LocalRetrieval";
import { filterShortChunks, filterEvidenceCandidates } from "@/Services/Query/EvidenceQuality";
import { uniqueQueryTexts, unseenQueryTexts, uniqueRouteCandidates } from "@/Lib/QueryRoutes";
import { selectedLexicalSearch, selectedEntitySearch, selectedAnnSearch } from "@/Services/Query/Search/Backend";
import { isElasticBackend, ElasticSearchError } from "@/Services/Query/Search/ElasticClient";
import { assertElasticProjectionFresh } from "@/Services/Query/Search/ProjectionGuard";
import { rrfFuse } from "@/Services/Query/RRF";
import { rerank } from "@/Services/Query/Reranker";
import { fuseCandidates, bestViewPerObject } from "@/Services/Query/CandidateFusion";
import { onlineSearch } from "@/Services/Online/OnlineSearch";
import { loadDocMetadata, persistAndStreamEvidence } from "@/Services/Query/EvidenceBuilder";
import { streamChat } from "@/Providers/LLM";
import { buildSystemPrompt, buildUserPrompt, type SearchContext } from "@/Services/Query/AnswerPrompt";
import { dropUnmappedCitations, remapShortCitations } from "@/Services/Query/CitationRepair";
import { getSettings, isReindexRequired } from "@/Services/Settings";
import { captureEmbeddingRead, assertEmbeddingReadUnchanged } from "@/Services/Ingestion/EmbeddingProvenance";
import { getLocalSearchSettingsIdentity, assertLocalSearchSettingsUnchanged } from "@/Services/Query/LocalSearchPolicy";
import { preflightCheck } from "@/Services/Preflight";
import { writeTraceFiles, PID, type SpanHandle } from "@/Lib/Pipeline/Tracer";
import type { CandidateEvidence, MetadataFallback, QueryFilters, QueryProgress } from "@/Types/Query";
import { queryFiltersSchema } from "@/Types/Query";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { PipelineContext } from "@/Lib/Pipeline/PipelineContext";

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
  fresh?: boolean,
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
    let ctx: PipelineContext | null = null;
    let earlyAnnSpan: SpanHandle | null = null;
    try {
      if (isElasticBackend() && searchMode !== "local") {
        throw new ElasticSearchError(
          "The Elasticsearch experiment supports local search on a frozen snapshot. Use the legacy backend for online or hybrid acquisition.",
        );
      }
      // Snapshot settings once — entire pipeline sees the same config
      const settings = getSettings();
      const searchConfigIdentity = getLocalSearchSettingsIdentity();

      // FTS-only degradation during reindex (instead of hard 503 block)
      const ftsOnly = isReindexRequired();
      const embeddingSnapshot = ftsOnly
        ? null
        : captureEmbeddingRead(settings.embedding, settings.retrieval.skipImages);
      const verifyRetrievalSnapshot = (): void => {
        assertLocalSearchSettingsUnchanged(searchConfigIdentity);
        if (embeddingSnapshot == null) return;
        const current = getSettings();
        assertEmbeddingReadUnchanged(embeddingSnapshot, current.embedding, current.retrieval.skipImages);
      };
      if (ftsOnly) {
        write("status", {
          step: "degradation",
          detail: "Embedding provenance is unverified or changed; run citemine reindex. Using keyword search only.",
        });
      }

      // Preflight: fail fast if required providers are missing/disabled
      preflightCheck(settings, searchMode, { listOnly, ftsOnly });
      const backendIdentity = await assertElasticProjectionFresh(signal);

      ctx = createPipelineContext({ queryId, libraryId, settings, write, signal });
      ctx.tracer.nameTid(PID.PIPELINE, 1, "main");
      ctx.tracer.nameTid(PID.PIPELINE, 2, "early_ann");
      ctx.tracer.nameTid(PID.PIPELINE, 3, "early_fts");
      ctx.tracer.event("pipeline_mode", { attrs: { searchMode } });
      if (ftsOnly)
        ctx.tracer.event("fts_only_degradation", { attrs: { reason: "embedding_provenance_unverified_or_changed" } });

      // Persist query record (status=searching) — row already exists with status "queued" from route
      updateQueryStatus(queryId, "searching");

      if (filters !== undefined) {
        insertQueryFilters(queryId, filters);
      }

      // ① Planning + Early Retrieval (overlapped)
      // Start FTS+ANN with original question immediately while LLM generates rewrites
      ctx.checkAbort();
      ctx.progress.stage("planning", "start", "Analyzing question");
      const planSpan = ctx.tracer.startSpan("planning", { kind: "llm", pid: PID.PIPELINE, tid: 1 });
      const { retrieval: retrievalConfig } = settings;
      const limit = retrievalConfig.maxCandidates;

      const notifyDegradation = (msg: string): void => {
        if (ctx != null) ctx.updateStep("degradation", msg);
      };

      // Launch early retrieval during planning (local/hybrid only)
      let earlyAnnPromise: Promise<CandidateEvidence[]> | null = null;
      let earlyAnnFailure: Error | null = null;
      let earlyFts: CandidateEvidence[] = [];
      if (searchMode !== "online") {
        if (!ftsOnly) {
          earlyAnnSpan = ctx.tracer.startSpan("early_ann", { kind: "retriever", pid: PID.PIPELINE, tid: 2 });
          earlyAnnPromise = selectedAnnSearch([question], limit, libraryId, signal, ctx.tracer).catch((err) => {
            if (signal != null && signal.aborted) return [] as CandidateEvidence[];
            if (err instanceof ElasticSearchError || err instanceof ConflictError) {
              earlyAnnFailure = err;
              return [];
            }
            log.warn({ module: "Retrieval" }, `Early ANN failed: ${(err as Error).message}`);
            earlyAnnSpan?.setStatus("degraded");
            notifyDegradation(`Early ANN search failed, using FTS-only results`);
            return [] as CandidateEvidence[];
          });
        }
        {
          const efSpan = ctx.tracer.startSpan("early_fts", { kind: "retriever", pid: PID.PIPELINE, tid: 3 });
          try {
            earlyFts = await selectedLexicalSearch([question], limit, libraryId, undefined, signal);
            efSpan.setAttr("resultCount", earlyFts.length);
          } catch (err) {
            efSpan.setStatus("error");
            if (isElasticBackend() || signal?.aborted === true) throw err;
            log.warn({ module: "Retrieval" }, `Early FTS failed: ${(err as Error).message}`);
            notifyDegradation("Early FTS search failed, using ANN-only results");
          } finally {
            efSpan.end();
          }
        }
      }

      const libraryLanguages = getLanguageDistribution(libraryId);
      const plan = await planQuery(question, settings.llm.planner, signal, libraryLanguages, (u) => {
        planSpan.setAttr("model", settings.llm.planner.model);
        planSpan.setAttr("input_tokens", u.inputTokens);
        planSpan.setAttr("output_tokens", u.outputTokens);
        if (u.cachedInputTokens != null) planSpan.setAttr("cache_read_tokens", u.cachedInputTokens);
        if (u.cacheCreationTokens != null) planSpan.setAttr("cache_creation_tokens", u.cacheCreationTokens);
      });
      planSpan.end();
      verifyRetrievalSnapshot();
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

        let earlyAnn: CandidateEvidence[];
        const waitSpan =
          earlyAnnPromise !== null
            ? ctx.tracer.startSpan("wait_for_early_ann", { kind: "chain", pid: PID.PIPELINE, tid: 1 })
            : null;
        try {
          earlyAnn = earlyAnnPromise !== null ? await earlyAnnPromise : [];
          if (earlyAnnFailure !== null) throw earlyAnnFailure;
          earlyAnnSpan?.setAttr("resultCount", earlyAnn.length);
        } catch (err) {
          earlyAnnSpan?.setStatus("error");
          throw err;
        } finally {
          waitSpan?.end();
          earlyAnnSpan?.end();
        }
        ctx.checkAbort();
        verifyRetrievalSnapshot();
        const lexicalVariants = uniqueQueryTexts([...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])]);
        const coreEntities = uniqueQueryTexts(plan.coreEntities ?? []);
        // The early route has no entity constraint, so identical text with entities is a distinct query.
        const expandedFtsQueries =
          coreEntities.length > 0 ? lexicalVariants : unseenQueryTexts(lexicalVariants, [question]);
        const { ftsWeight, annWeight } = retrievalConfig;
        const lists: CandidateEvidence[][] = [earlyFts, earlyAnn];
        const weights: number[] = [ftsWeight, annWeight];

        const exFtsSpan = ctx.tracer.startSpan("expanded_fts", {
          kind: "retriever",
          pid: PID.PIPELINE,
          tid: 1,
          attrs: { queryCount: expandedFtsQueries.length },
        });
        try {
          const expandedFtsRoutes = await Promise.all(
            expandedFtsQueries.map((query) => selectedLexicalSearch([query], limit, libraryId, coreEntities, signal)),
          );
          ctx.checkAbort();
          verifyRetrievalSnapshot();
          exFtsSpan.setAttr(
            "resultCount",
            expandedFtsRoutes.reduce((total, route) => total + route.length, 0),
          );
          lists.push(...expandedFtsRoutes);
          weights.push(...expandedFtsRoutes.map(() => ftsWeight));
        } catch (err) {
          exFtsSpan.setStatus("error");
          throw err;
        } finally {
          exFtsSpan.end();
        }

        if (!ftsOnly) {
          const expandedAnnQueries = unseenQueryTexts([...plan.rewrites, ...(plan.nativeRewrites ?? [])], [question]);
          const exAnnSpan = ctx.tracer.startSpan("expanded_ann", {
            kind: "retriever",
            pid: PID.PIPELINE,
            tid: 1,
            attrs: { queryCount: expandedAnnQueries.length },
          });
          try {
            const expandedAnnRoutes = await Promise.all(
              expandedAnnQueries.map((query) =>
                selectedAnnSearch([query], limit, libraryId, signal, ctx?.tracer).catch((err) => {
                  if (
                    err instanceof ElasticSearchError ||
                    err instanceof ConflictError ||
                    signal?.aborted === true ||
                    (err instanceof Error && err.name === "AbortError")
                  )
                    throw err;
                  log.warn({ module: "Retrieval" }, `Expanded ANN failed: ${(err as Error).message}`);
                  exAnnSpan.setStatus("degraded");
                  notifyDegradation("Expanded vector search skipped; results use the remaining retrieval routes.");
                  return [] as CandidateEvidence[];
                }),
              ),
            );
            ctx.checkAbort();
            verifyRetrievalSnapshot();
            exAnnSpan.setAttr(
              "resultCount",
              expandedAnnRoutes.reduce((total, route) => total + route.length, 0),
            );
            lists.push(...expandedAnnRoutes);
            weights.push(...expandedAnnRoutes.map(() => annWeight));
          } catch (err) {
            exAnnSpan.setStatus("error");
            throw err;
          } finally {
            exAnnSpan.end();
          }
        }

        // Entity-only FTS: separate retrieval path for cross-language recall.
        // Searches both English coreEntities and nativeCoreEntities (if available)
        // to handle papers with either English or native-language title prefixes.
        if (plan.coreEntities != null && plan.coreEntities.length > 0) {
          const allEntities = uniqueQueryTexts([...plan.coreEntities, ...(plan.nativeCoreEntities ?? [])]);
          const entSpan = ctx.tracer.startSpan("entity_fts", { kind: "retriever", pid: PID.PIPELINE, tid: 1 });
          const entityFts = await selectedEntitySearch(allEntities, limit, libraryId, signal);
          entSpan.setAttr("resultCount", entityFts.length);
          entSpan.end();
          if (entityFts.length > 0) {
            lists.push(entityFts);
            weights.push(ftsWeight);
          }
        }

        const fused = rrfFuse(lists.map(uniqueRouteCandidates), retrievalConfig.rrfK, weights);
        const fillSpan = ctx.tracer.startSpan("fill_content", { kind: "tool", pid: PID.PIPELINE, tid: 1 });
        try {
          await fillContent(fused);
        } catch (err) {
          fillSpan.setStatus("error");
          throw err;
        } finally {
          fillSpan.end();
        }
        const withContent = bestViewPerObject(filterEvidenceCandidates(filterShortChunks(fused), signal));
        if (mergedFilters !== undefined) {
          const afSpan = ctx.tracer.startSpan("apply_filters", {
            kind: "chain",
            pid: PID.PIPELINE,
            tid: 1,
            attrs: { inputCount: withContent.length },
          });
          localCandidates = applyFiltersWithRelaxation(withContent, mergedFilters, notifyDegradation);
          afSpan.setAttr("outputCount", localCandidates.length);
          afSpan.end();
        } else {
          localCandidates = withContent;
        }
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
        const onlineResult = await onlineSearch(
          plan,
          mergedFilters,
          write,
          libraryId,
          signal,
          settings.onlineSearch,
          ctx.tracer,
          ctx.funnel,
          { fresh },
        );
        metadataFallbacks = onlineResult.metadataFallbacks;
        ctx.stopTimer("online_search");
        progress.timings = ctx.getTimings();

        // Re-retrieve only newly ingested papers (avoid re-searching entire library)
        ctx.progress.stage("retrieval", "progress", "Searching newly ingested papers");
        ctx.startTimer("retrieval_expanded");
        const expandedCandidates = await localRetrieval(plan, {
          filters: mergedFilters,
          onDegradation: notifyDegradation,
          libraryIds: [libraryId],
          retrievalConfig: settings.retrieval,
          signal,
          ftsOnly,
          rerankResults: false,
          paperIds: onlineResult.ingested.length > 0 ? onlineResult.ingested : undefined,
        });
        ctx.stopTimer("retrieval_expanded");
        progress.timings = ctx.getTimings();
        // Hybrid: merge initial local candidates with online retrieval (dedup by viewId)
        if (searchMode === "hybrid" && localCandidates.length > 0) {
          const seenIds = new Set(expandedCandidates.map((c) => c.viewId));
          for (const c of localCandidates) {
            if (!seenIds.has(c.viewId)) expandedCandidates.push(c);
          }
        }
        localCandidates = expandedCandidates;
      }

      // Provenance: record recalled chunk counts per paper
      if ((await assertElasticProjectionFresh(signal)) !== backendIdentity) {
        throw new ElasticSearchError("ES projection generation changed during retrieval; retry the query");
      }
      verifyRetrievalSnapshot();
      if (ctx.funnel != null && localCandidates.length > 0) {
        const recalledPerWork = new Map<string, number>();
        for (const c of localCandidates) {
          recalledPerWork.set(c.workId, (recalledPerWork.get(c.workId) ?? 0) + 1);
        }
        for (const [workId, count] of recalledPerWork) {
          ctx.funnel.recordRecalledChunks(workId, count);
        }
      }

      // Early stop: no evidence found after all retrieval + filter relaxation
      if (localCandidates.length === 0) {
        ctx.tracer.event("no_evidence", { attrs: { searchMode } });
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
        writeTraceFiles(queryId, ctx.tracer);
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
        verifyRetrievalSnapshot();
        reranked = await rerank(question, diverseCandidates, signal, ctx.tracer);
      } catch (err) {
        // Reranker is optional — degrade to RRF-only ranking when unavailable
        if (err instanceof ConflictError || (err instanceof Error && err.name === "AbortError")) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        const cause =
          err instanceof Error && err.cause != null ? ` (${(err.cause as Error).message ?? err.cause})` : "";
        log.warn({ module: "Reranker" }, `Reranker unavailable, using RRF-only ranking: ${msg}${cause}`);
        ctx.tracer.event("reranker_degradation", { attrs: { reason: msg } });
        notifyDegradation("Reranker unavailable, results ranked by retrieval score only");
        reranked = diverseCandidates;
      }
      verifyRetrievalSnapshot();
      ctx.stopTimer("reranking");
      progress.timings = ctx.getTimings();

      // ④ Position-aware blending: mix normalized RRF score with reranker score
      // based on the candidate's pre-reranker position. Top RRF positions trust
      // retrieval more (BM25 IDF signal preserved), tail trusts reranker more.
      // Truncation to topN happens here (moved from reranker — reranker now scores only).
      let topK = blendAndSort(reranked, rrfRankMap, settings.reranker.topN);

      const minScore = retrievalConfig.minRerankScore;
      const beforeFilter = topK.length;
      const topKBeforeScoreFilter = topK;
      topK = topK.filter((c) => c.rerankScore == null || c.rerankScore >= minScore);
      if (beforeFilter > topK.length && ctx.funnel != null) {
        const survivedWorkIds = new Set(topK.map((c) => c.workId));
        const droppedWorkIds = new Set(
          topKBeforeScoreFilter.filter((c) => c.rerankScore != null && c.rerankScore < minScore).map((c) => c.workId),
        );
        for (const wid of droppedWorkIds) {
          if (!survivedWorkIds.has(wid)) ctx.funnel.markBelowThreshold(wid);
        }
      }
      if (topK.length === 0 && beforeFilter > 0) {
        ctx.tracer.event("all_below_threshold", {
          attrs: { beforeFilter, minRerankScore: minScore },
        });
      }

      if (topK.length === 0) {
        ctx.tracer.event("no_evidence_after_rerank", { attrs: { searchMode, beforeFilter } });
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
        writeTraceFiles(queryId, ctx.tracer);
        return;
      }

      // ⑤ Build evidence + SSE push
      if ((await assertElasticProjectionFresh(signal)) !== backendIdentity) {
        throw new ElasticSearchError("ES projection generation changed before evidence delivery; retry the query");
      }
      verifyRetrievalSnapshot();
      ctx.progress.stage("evidence", "start", "Building evidence");
      progress.step = "evidence";

      const evidenceSpan = ctx.tracer.startSpan("evidence_build", { kind: "chain", pid: PID.PIPELINE, tid: 1 });
      const docMeta = loadDocMetadata(topK);
      const MIN_KEYWORD_SCORE = 3;
      const MAX_QUALITY_TIER = 2;
      const worthyFallbacks = metadataFallbacks.filter(
        (fb) => fb.keywordScore >= MIN_KEYWORD_SCORE || (fb.qualityTier != null && fb.qualityTier <= MAX_QUALITY_TIER),
      );
      persistAndStreamEvidence(queryId, topK, docMeta, worthyFallbacks, write);
      evidenceSpan.setAttr("evidenceCount", topK.length);
      evidenceSpan.setAttr("fallbackCount", worthyFallbacks.length);
      evidenceSpan.end();

      // Provenance: record evidence chunk counts back to funnel + emit aggregate event
      if (ctx.funnel != null) {
        const perWorkChunks = new Map<string, { count: number; maxScore: number }>();
        for (const c of topK) {
          const e = perWorkChunks.get(c.workId) ?? { count: 0, maxScore: 0 };
          e.count++;
          if (c.rerankScore != null && c.rerankScore > e.maxScore) e.maxScore = c.rerankScore;
          perWorkChunks.set(c.workId, e);
        }
        for (const [workId, agg] of perWorkChunks) {
          ctx.funnel.recordEvidence(workId, agg.count, agg.maxScore > 0 ? agg.maxScore : null);
        }

        // provenance:evidence event — per-provider evidence chunk count
        const byProviderEvidenceChunks: Record<string, number> = {};
        const evidencePapers: Array<{
          doi: string | null;
          title: string;
          sources: string[];
          chunkCount: number;
          maxRerankScore: number | null;
        }> = [];
        for (const [workId, agg] of perWorkChunks) {
          const meta = docMeta.get(workId);
          let sources: string[] = [];
          if (meta?.sources != null) {
            try {
              const parsed: unknown = JSON.parse(meta.sources);
              if (Array.isArray(parsed)) sources = parsed.filter((s): s is string => typeof s === "string");
            } catch {
              /* malformed JSON, skip */
            }
          }
          for (const s of sources) byProviderEvidenceChunks[s] = (byProviderEvidenceChunks[s] ?? 0) + agg.count;
          evidencePapers.push({
            doi: meta?.doi ?? null,
            title: (meta?.title ?? "").slice(0, 120),
            sources,
            chunkCount: agg.count,
            maxRerankScore: agg.maxScore > 0 ? agg.maxScore : null,
          });
        }
        ctx.tracer.event("provenance:evidence", {
          pid: PID.PIPELINE,
          attrs: {
            evidenceChunkCount: topK.length,
            uniquePaperCount: perWorkChunks.size,
            byProviderEvidenceChunks,
            evidencePapers,
          },
        });

        // Final provenance:funnel dump — full per-paper journey
        ctx.funnel.finalize();
        ctx.tracer.event("provenance:funnel", {
          pid: PID.PIPELINE,
          attrs: {
            entryCount: ctx.funnel.size(),
            entries: ctx.funnel.list(),
          },
        });
      }

      // ⑥ Answer generation (streaming) — skip in list-only mode
      if (listOnly !== true) {
        ctx.checkAbort();
        ctx.progress.stage("answering", "start", "Generating answer");
        progress.step = "answering";
        progress.status = "answering";
        updateQueryStatus(queryId, "answering");

        const ansSpan = ctx.tracer.startSpan("answering", { kind: "llm", pid: PID.PIPELINE, tid: 1 });
        const systemPrompt = buildSystemPrompt(customPrompt);
        const searchContext: SearchContext = {
          searchMode,
          filters: mergedFilters,
          localPaperCount: getLibraryWorkCount(libraryId),
        };
        const { prompt: userPrompt, idMap } = buildUserPrompt(topK, plan, docMeta, worthyFallbacks, searchContext);
        const validCitationIds = new Set(idMap.values());

        let fullAnswer = "";
        let lastAnswerPersistLen = 0;
        const ANSWER_PERSIST_INTERVAL = 2000;
        const ANSWER_TIMEOUT_MS = 5 * 60 * 1000;
        const answerSignal =
          signal != null
            ? AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)])
            : AbortSignal.timeout(ANSWER_TIMEOUT_MS);
        const answerStartMs = Date.now();
        let ttftMs: number | undefined;
        ansSpan.setAttr("model", settings.llm.answer.model);
        for await (const delta of streamChat(systemPrompt, userPrompt, settings.llm.answer, answerSignal, (u) => {
          ansSpan.setAttr("input_tokens", u.inputTokens);
          ansSpan.setAttr("output_tokens", u.outputTokens);
          if (u.cachedInputTokens != null) ansSpan.setAttr("cache_read_tokens", u.cachedInputTokens);
          if (u.cacheCreationTokens != null) ansSpan.setAttr("cache_creation_tokens", u.cacheCreationTokens);
        })) {
          if (ttftMs == null && delta.length > 0) ttftMs = Date.now() - answerStartMs;
          fullAnswer += delta;
          write("answer_delta", { text: delta });
          if (fullAnswer.length - lastAnswerPersistLen >= ANSWER_PERSIST_INTERVAL) {
            updateQueryAnswer(queryId, fullAnswer);
            lastAnswerPersistLen = fullAnswer.length;
          }
        }
        if (ttftMs != null) ansSpan.setAttr("ttft_ms", ttftMs);
        ansSpan.end();
        progress.timings = ctx.getTimings();

        // If stream ended because of abort (not natural completion), don't persist truncated answer
        ctx.checkAbort();

        // Translate the LLM's short [E#] tags back to canonical ctx-/meta- ids, then drop any citation
        // that still doesn't map (mistyped tag) so the UI never renders a broken citation chip.
        const finalAnswer = dropUnmappedCitations(remapShortCitations(fullAnswer, idMap), validCitationIds);
        write("answer", { text: finalAnswer });
        updateQueryAnswer(queryId, finalAnswer);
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
      writeTraceFiles(queryId, ctx.tracer);

      progress.status = "done";
    } catch (err) {
      earlyAnnSpan?.end();
      if (ctx != null) {
        ctx.stopAllTimers();
        if (err instanceof AbortError || (signal != null && signal.aborted)) {
          ctx.tracer.event("abort", { attrs: { elapsedMs: Date.now() - startedAt } });
        }
        writeTraceFiles(queryId, ctx.tracer);
      }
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
    includePaperTypes: user.includePaperTypes ?? suggested.includePaperTypes,
    excludePaperTypes: unionArrays(user.excludePaperTypes, suggested.excludePaperTypes),
    languages: user.languages ?? suggested.languages,
  });
}

function unionArrays(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  if (a == null) return b;
  if (b == null) return a;
  return [...new Set([...a, ...b])];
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
