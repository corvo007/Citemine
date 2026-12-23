import { AbortError, createPipelineContext } from "@/Lib/Pipeline/PipelineContext";
import { apiErrorCode, BadRequestError, ConflictError, ProviderError } from "@/Lib/Errors/ApiError";
import { errorText, withErrorContext } from "@/Lib/Errors/ErrorContext";
import { runWithLogContext, log } from "@/Lib/Logger";
import { recordRunFirstEvidence, recordRunFunnel, recordRunPlan, recordRunStage } from "@/Lib/Telemetry/RunAccumulator";
import {
  updateQueryStatus,
  updateQueryAnswer,
  finalizeQuery,
  finalizeQueryAbort,
  setQueryError,
} from "@/Services/Query/QueryRepository";
import { getWorkCountForLibraries, getLanguageDistribution } from "@/Services/Library/CorpusStats";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { startRunRationale, type RunRationale } from "@/Services/Query/RunRationale";
import { trackQueryProgress } from "@/Services/Query/RunningProgress";
import { localRetrieval, fillContent } from "@/Services/Query/LocalRetrieval";
import { ftsSearch, ftsEntitySearch } from "@/Services/Query/FtsSearch";
import { annSearch, annSearchRoutes } from "@/Services/Query/AnnSearch";
import { applyFiltersWithRelaxation, resolveEligibleWorkIds } from "@/Services/Query/RetrievalFilters";
import { hasActiveFilters } from "@/Lib/Query/MetadataFilter";
import { filterShortChunks, filterEvidenceCandidates } from "@/Services/Query/EvidenceQuality";
import { completeTableEvidence } from "@/Services/Query/TableEvidence";
import { uniqueQueryTexts, unseenQueryTexts, uniqueRouteCandidates } from "@/Lib/Query/RouteDedup";
import { localConceptGroups } from "@/Lib/Query/LexicalConcepts";
import { rrfFuse } from "@/Lib/Query/RRF";
import { rerank } from "@/Services/Query/Reranker";
import { fuseCandidates, bestViewPerObject, keepCitedPapers } from "@/Lib/Query/CandidateFusion";
import { ctxId, metaId } from "@/Lib/Evidence/ContextIds";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { questionNamingCitedPapers, questionWithoutCitations } from "@/Lib/Query/PaperMentions";
import { onlineSearch } from "@/Services/Online/OnlineSearch";
import {
  loadDocMetadata,
  loadExtractionIssues,
  persistAndStreamEvidence,
  streamPreliminaryEvidence,
} from "@/Services/Query/EvidenceBuilder";
import { streamChat } from "@/Providers/LLM";
import type { TokenUsage } from "@/Providers/LLM/Types";
import { buildSystemPrompt, buildUserPrompt, type SearchContext } from "@/Services/Query/AnswerPrompt";
import {
  bracketBareShortTags,
  dropUnmappedCitations,
  normalizeCitationBrackets,
  remapShortCitations,
} from "@/Lib/Report/CitationRepair";
import { getSettings, isReindexRequired } from "@/Services/Settings";
import { holdDiscourseLabelling } from "@/Services/Discourse/DiscourseTagger";
import { preflightCheck } from "@/Services/Preflight";
import { prewarmOcr } from "@/Services/Ingestion/OCR";
import { finishTrace, PID, type SpanHandle } from "@/Lib/Pipeline/Tracer";
import type {
  CandidateEvidence,
  LiteraturePreference,
  MetadataFallback,
  QueryFilters,
  TailAbstract,
  QueryProgress,
} from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import type { LibraryScope, PaperMention } from "@/Types/Library";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { PipelineContext } from "@/Lib/Pipeline/PipelineContext";
import { mergeFilters } from "@/Lib/Query/QueryFilters";

/** An online search puts the papers it fetches in this library. */
function requireIngestTarget(libraryId: string | null): string {
  if (libraryId == null) throw new BadRequestError("An online search needs the library its papers go to");
  return libraryId;
}

/** Execute a local-mode query (Phase 5 extends to online/hybrid) */
export async function executeQuery(
  queryId: string,
  question: string,
  searchMode: "local" | "online" | "hybrid",
  filters: QueryFilters | undefined,
  customPrompt: string | undefined,
  write: SseWriter,
  /** The library searched, or for a search over every library where online papers go (null: a local one). */
  libraryId: string | null,
  signal?: AbortSignal,
  listOnly?: boolean,
  fresh?: boolean,
  /** Libraries searched locally; defaults to [libraryId]. Online papers are always ingested into libraryId. */
  scope?: LibraryScope,
  /** Papers the question cites with @: their passages always make the listing. */
  mentions: PaperMention[] = [],
  /** Which papers an online search favors, and how the answer opens. */
  preference: LiteraturePreference = "balanced",
): Promise<void> {
  const scopeIds = scope ?? (libraryId != null ? [libraryId] : null);
  if (scopeIds == null) throw new BadRequestError("A search names the libraries it reads");
  // Checked before any model call: the route requires it, older callers may not.
  const ingestTarget = searchMode === "local" ? null : requireIngestTarget(libraryId);
  return runWithLogContext({ queryId, libraryId }, async () => {
    // Background sentence labelling waits while the search runs, so extraction and retrieval keep the CPU.
    const resumeLabelling = holdDiscourseLabelling();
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
    // A page that joins the run mid-way reads its current step from here (Replay).
    const untrackProgress = trackQueryProgress(progress);
    let ctx: PipelineContext | null = null;
    let rationale: RunRationale | null = null;
    let earlyAnnSpan: SpanHandle | null = null;
    try {
      // Snapshot settings once — entire pipeline sees the same config
      const settings = getSettings();
      const citedPapers = resolvePaperMentions(mentions, "skip");
      const citedIds = new Set(citedPapers.map((paper) => paper.paperId));
      // Searched with each @label as "[cited paper N]" (the planner is told which paper each is and when
      // their topics belong in the search); reranked and judged with each paper's title; the answer reads the labels.
      const searchQuestion = questionWithoutCitations(question, citedPapers);
      const judgedQuestion = questionNamingCitedPapers(question, citedPapers);

      // FTS-only degradation during reindex (instead of hard 503 block)
      const ftsOnly = isReindexRequired();

      // Preflight: fail fast if required providers are missing/disabled
      preflightCheck(settings, searchMode, { listOnly, ftsOnly });
      // Online papers may arrive as PDFs: their extractor loads its models during planning and search.
      if (ingestTarget != null) prewarmOcr();

      ctx = createPipelineContext({ queryId, libraryId, settings, write, signal });
      ctx.tracer.nameTid(PID.PIPELINE, 1, "main");
      ctx.tracer.nameTid(PID.PIPELINE, 2, "early_ann");
      ctx.tracer.nameTid(PID.PIPELINE, 3, "early_fts");
      ctx.tracer.nameTid(PID.PIPELINE, 4, "expanded_ann");
      ctx.tracer.event("pipeline_mode", { attrs: { searchMode } });
      if (ftsOnly) {
        ctx.progress.stage("degradation", "progress", {
          code: "keyword_only_index_mismatch",
          message: "Embedding provenance is unverified or changed; run citemine reindex. Using keyword search only.",
        });
        ctx.tracer.event("fts_only_degradation", { attrs: { reason: "embedding_provenance_unverified_or_changed" } });
      }

      // Persist query record (status=searching) — row already exists with status "queued" from route,
      // which stored the request's filters and answer instructions with it.
      updateQueryStatus(queryId, "searching");

      // Why each listed passage bears on the question, shown on every run beside the answer, which does
      // not wait for it. The aspects arrive beside retrieval.
      rationale = startRunRationale({
        queryId,
        question: judgedQuestion,
        cited: citedPapers,
        config: settings.llm.judge,
        concurrency: settings.retrieval.judgeConcurrency,
        write,
        signal,
      });

      // ① Planning + Early Retrieval (overlapped)
      // Start FTS+ANN with original question immediately while LLM generates rewrites
      ctx.checkAbort();
      ctx.progress.stage("planning", "start", { code: "planning", message: "Analyzing question" });
      progress.step = "planning";
      const planSpan = ctx.tracer.startSpan("planning", { kind: "llm", pid: PID.PIPELINE, tid: 1 });
      const { retrieval: retrievalConfig } = settings;
      const limit = retrievalConfig.maxCandidates;

      const notifyDegradation = (notice: ProgressLine): void => {
        if (ctx != null) ctx.progress.stage("degradation", "progress", notice);
      };

      // Launch early retrieval during planning (local/hybrid only)
      let earlyAnnPromise: Promise<CandidateEvidence[]> | null = null;
      let earlyAnnFailure: Error | null = null;
      let earlyFts: CandidateEvidence[] = [];
      if (searchMode !== "online") {
        if (!ftsOnly) {
          earlyAnnSpan = ctx.tracer.startSpan("early_ann", { kind: "retriever", pid: PID.PIPELINE, tid: 2 });
          earlyAnnPromise = annSearch([searchQuestion], limit, scopeIds, signal, ctx.tracer)
            .then((results) => {
              earlyAnnSpan?.setAttr("resultCount", results.length);
              return results;
            })
            .catch((err) => {
              if (signal != null && signal.aborted) return [] as CandidateEvidence[];
              if (err instanceof ConflictError) {
                earlyAnnFailure = err;
                earlyAnnSpan?.setStatus("error");
                return [];
              }
              const reason = errorText(err);
              log.warn({ module: "Retrieval" }, `Early ANN failed: ${reason}`);
              earlyAnnSpan?.setStatus("degraded");
              notifyDegradation({
                code: "vector_search_failed",
                message: "Early ANN search failed, using FTS-only results",
                error: reason,
              });
              return [] as CandidateEvidence[];
            })
            .finally(() => {
              earlyAnnSpan?.end();
            });
        }
        {
          const efSpan = ctx.tracer.startSpan("early_fts", { kind: "retriever", pid: PID.PIPELINE, tid: 3 });
          try {
            earlyFts = ftsSearch([searchQuestion], limit, scopeIds);
            efSpan.setAttr("resultCount", earlyFts.length);
          } catch (err) {
            efSpan.setStatus("error");
            if (signal?.aborted === true) throw err;
            const reason = errorText(err);
            log.warn({ module: "Retrieval" }, `Early FTS failed: ${reason}`);
            notifyDegradation({
              code: "keyword_search_failed",
              message: "Early FTS search failed, using ANN-only results",
              error: reason,
            });
          } finally {
            efSpan.end();
          }
        }
      }

      const libraryLanguages = getLanguageDistribution(scopeIds);
      const plan = await planQuery(
        searchQuestion,
        settings.llm.planner,
        signal,
        libraryLanguages,
        (u) => {
          planSpan.setAttr("model", settings.llm.planner.model);
          planSpan.setAttr("input_tokens", u.inputTokens);
          planSpan.setAttr("output_tokens", u.outputTokens);
          if (u.cachedInputTokens != null) planSpan.setAttr("cache_read_tokens", u.cachedInputTokens);
          if (u.cacheCreationTokens != null) planSpan.setAttr("cache_creation_tokens", u.cacheCreationTokens);
        },
        citedPapers,
      );
      planSpan.end();
      progress.timings = ctx.getTimings();
      recordRunPlan(queryId, {
        domain: plan.domain,
        subfield: plan.subfield ?? null,
        queryIntent: plan.queryIntent,
        sourceLanguage: plan.sourceLanguage,
        hasFilters: plan.suggestedFilters != null || filters != null,
      });
      rationale.useConcepts(localConceptGroups(plan), plan.questionAnalysis);

      // Merge user-specified filters with planner-suggested filters (stricter wins)
      const mergedFilters = mergeFilters(filters, plan.suggestedFilters);

      // ② Expanded Retrieval + merge with early results
      let localCandidates: CandidateEvidence[] = [];
      if (searchMode !== "online") {
        ctx.checkAbort();
        ctx.progress.stage("retrieval", "start", { code: "local_search", message: "Searching local library" });
        progress.step = "retrieval";
        ctx.startTimer("retrieval");

        if (earlyAnnFailure !== null) throw earlyAnnFailure;
        const lexicalVariants = uniqueQueryTexts([...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])]);
        const concepts = localConceptGroups(plan);
        // The early route has no concept constraint, so identical text with concepts is a distinct query.
        const expandedFtsQueries =
          concepts.length > 0 ? lexicalVariants : unseenQueryTexts(lexicalVariants, [searchQuestion]);
        const { ftsWeight, annWeight } = retrievalConfig;

        // Pre-filter eligible works when metadata filters are active so ineligible works cannot fill top-K slots.
        let eligibleWorkIds: string[] | undefined;
        let effectiveFilters = mergedFilters;
        let prefilterRelaxed = false;
        let noEligibleWorks = false;
        if (mergedFilters != null && hasActiveFilters(mergedFilters)) {
          const prefiltered = resolveEligibleWorkIds(scopeIds, mergedFilters, undefined, notifyDegradation);
          if (prefiltered.workIds.length === 0) {
            noEligibleWorks = true;
          } else {
            eligibleWorkIds = prefiltered.workIds;
            effectiveFilters = prefiltered.effectiveFilters;
            prefilterRelaxed = prefiltered.relaxed;
          }
        }

        // Start batched expanded ANN immediately after planning — before awaiting early ANN and
        // before synchronous FTS — so both remote embedding calls overlap with each other and SQLite FTS.
        let exAnnSpan: SpanHandle | null = null;
        let expandedAnnPromise: Promise<CandidateEvidence[][]> | null = null;
        let expandedAnnFailure: Error | null = null;
        if (!ftsOnly && !noEligibleWorks) {
          const expandedAnnQueries = unseenQueryTexts(
            [...plan.rewrites, ...(plan.nativeRewrites ?? [])],
            [searchQuestion],
          );
          if (expandedAnnQueries.length > 0) {
            exAnnSpan = ctx.tracer.startSpan("expanded_ann", {
              kind: "retriever",
              pid: PID.PIPELINE,
              tid: 4,
              attrs: { queryCount: expandedAnnQueries.length },
            });
            expandedAnnPromise = annSearchRoutes(
              expandedAnnQueries,
              limit,
              scopeIds,
              signal,
              ctx.tracer,
              eligibleWorkIds,
            )
              .then((routes) => {
                exAnnSpan?.setAttr(
                  "resultCount",
                  routes.reduce((total, route) => total + route.length, 0),
                );
                return routes;
              })
              .catch((err) => {
                if (
                  err instanceof ConflictError ||
                  signal?.aborted === true ||
                  (err instanceof Error && err.name === "AbortError")
                ) {
                  expandedAnnFailure = err instanceof Error ? err : new Error(String(err));
                  exAnnSpan?.setStatus("error");
                  return [] as CandidateEvidence[][];
                }
                log.warn({ module: "Retrieval" }, `Expanded ANN failed: ${(err as Error).message}`);
                exAnnSpan?.setStatus("degraded");
                notifyDegradation({
                  code: "expanded_vector_search_skipped",
                  message: "Expanded vector search skipped; results use the remaining retrieval routes.",
                });
                return [] as CandidateEvidence[][];
              })
              .finally(() => {
                exAnnSpan?.end();
              });
          }
        }

        let expandedFtsRoutes: CandidateEvidence[][] = [];
        const exFtsSpan = ctx.tracer.startSpan("expanded_fts", {
          kind: "retriever",
          pid: PID.PIPELINE,
          tid: 1,
          attrs: { queryCount: expandedFtsQueries.length },
        });
        try {
          expandedFtsRoutes = noEligibleWorks
            ? []
            : expandedFtsQueries.map((query) => ftsSearch([query], limit, scopeIds, concepts, eligibleWorkIds));
          ctx.checkAbort();
          exFtsSpan.setAttr(
            "resultCount",
            expandedFtsRoutes.reduce((total, route) => total + route.length, 0),
          );
        } catch (err) {
          exFtsSpan.setStatus("error");
          exAnnSpan?.end();
          throw err;
        } finally {
          exFtsSpan.end();
        }

        // Concept-only FTS: separate retrieval path for cross-language recall. Each concept
        // accepts English or aligned source-language terms, so either language can match.
        let entityFts: CandidateEvidence[] = [];
        if (concepts.length > 0 && !noEligibleWorks) {
          const entSpan = ctx.tracer.startSpan("entity_fts", { kind: "retriever", pid: PID.PIPELINE, tid: 1 });
          entityFts = ftsEntitySearch(concepts, limit, scopeIds, eligibleWorkIds);
          entSpan.setAttr("resultCount", entityFts.length);
          entSpan.end();
        }

        let earlyAnn: CandidateEvidence[] = [];
        let expandedAnnRoutes: CandidateEvidence[][] = [];
        if (earlyAnnPromise !== null || expandedAnnPromise !== null) {
          const waitSpan = ctx.tracer.startSpan("wait_for_ann", { kind: "chain", pid: PID.PIPELINE, tid: 1 });
          try {
            [earlyAnn, expandedAnnRoutes] = await Promise.all([
              earlyAnnPromise ?? Promise.resolve<CandidateEvidence[]>([]),
              expandedAnnPromise ?? Promise.resolve<CandidateEvidence[][]>([]),
            ]);
            if (earlyAnnFailure !== null) throw earlyAnnFailure;
            if (expandedAnnFailure !== null) throw expandedAnnFailure;
            ctx.checkAbort();
          } finally {
            waitSpan.end();
          }
        }

        const lists: CandidateEvidence[][] = [earlyFts, earlyAnn, ...expandedFtsRoutes];
        const weights: number[] = [ftsWeight, annWeight, ...expandedFtsRoutes.map(() => ftsWeight)];
        if (entityFts.length > 0) {
          lists.push(entityFts);
          weights.push(ftsWeight);
        }
        if (expandedAnnRoutes.length > 0) {
          lists.push(...expandedAnnRoutes);
          weights.push(...expandedAnnRoutes.map(() => annWeight));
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
        const complete = completeTableEvidence(fused, signal);
        const longEnough = filterShortChunks(complete);
        const evidenceViews = filterEvidenceCandidates(longEnough, signal);
        const withContent = bestViewPerObject(evidenceViews);
        // How many passages each local step keeps, and from how many papers (11-15 evidence-count review).
        ctx.tracer.event("local_candidates", {
          attrs: {
            fusedViews: fused.length,
            withTables: complete.length,
            longEnough: longEnough.length,
            evidenceViews: evidenceViews.length,
            objects: withContent.length,
            papers: paperCount(withContent),
          },
        });
        if (effectiveFilters !== undefined) {
          const afSpan = ctx.tracer.startSpan("apply_filters", {
            kind: "chain",
            pid: PID.PIPELINE,
            tid: 1,
            attrs: { inputCount: withContent.length },
          });
          localCandidates = noEligibleWorks
            ? []
            : applyFiltersWithRelaxation(
                withContent,
                effectiveFilters,
                prefilterRelaxed ? undefined : notifyDegradation,
              );
          afSpan.setAttr("outputCount", localCandidates.length);
          afSpan.end();
        } else {
          localCandidates = withContent;
        }
        ctx.stopTimer("retrieval");
        progress.timings = ctx.getTimings();
        recordRunFunnel(queryId, { localHits: localCandidates.length });
      }

      // ②b Online Search — search + download + ingest new papers
      // Candidates that did not become full text are evidence by their abstracts, all of them: they
      // passed the reranker's floor or came by the co-citation path. A count of the question's words
      // (>= 3, or a tier 1-2 journal) gated them from before ranking had a floor; removed 11-10.
      // Candidates ranked past the acquisition list are listed by their abstracts too, for the reader
      // only: without them a topic the library lacks listed about 15 items (11-15, user).
      let metadataFallbacks: MetadataFallback[] = [];
      let abstractTail: TailAbstract[] = [];
      if (searchMode === "online" || searchMode === "hybrid") {
        ctx.checkAbort();
        ctx.progress.stage("online_search", "start", { code: "online_search", message: "Searching online databases" });
        progress.step = "online_search";
        ctx.startTimer("online_search");
        const target = requireIngestTarget(ingestTarget);
        const onlineResult = await onlineSearch(
          plan,
          mergedFilters,
          write,
          target,
          signal,
          settings.onlineSearch,
          ctx.tracer,
          ctx.funnel,
          { fresh, preference },
        );
        metadataFallbacks = onlineResult.metadataFallbacks;
        abstractTail = onlineResult.abstractTail;
        ctx.stopTimer("online_search");
        progress.timings = ctx.getTimings();

        // Search the passages of only the papers this online search brought in (ingested, or already
        // stored and reused). With none, nothing is searched again: an online search lists its
        // candidates' abstracts, a hybrid one also its local passages, never the target library's other
        // papers. Online mode shows it as its own step after the online one; hybrid ran its local step
        // before going online, so there it ends the online step instead of sending the progress back.
        if (onlineResult.ingested.length > 0) {
          const newPapersStage = searchMode === "hybrid" ? "online_search" : "retrieval";
          ctx.progress.stage(newPapersStage, "progress", {
            code: "new_papers_search",
            message: "Searching newly ingested papers",
          });
          progress.step = newPapersStage;
          ctx.startTimer("retrieval_expanded");
          const expandedCandidates = await localRetrieval(plan, {
            filters: mergedFilters,
            onDegradation: notifyDegradation,
            scope: [target],
            retrievalConfig: settings.retrieval,
            signal,
            ftsOnly,
            allCandidates: true,
            paperIds: onlineResult.ingested,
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
      }

      // Cited papers are searched wherever they are stored and whatever the filters: the user named them.
      if (citedPapers.length > 0) {
        ctx.checkAbort();
        const fromCited = await localRetrieval(plan, {
          onDegradation: notifyDegradation,
          scope: "all",
          retrievalConfig: settings.retrieval,
          signal,
          ftsOnly,
          allCandidates: true,
          paperIds: [...citedIds],
        });
        const seen = new Set(localCandidates.map((c) => c.viewId));
        localCandidates = [...localCandidates, ...fromCited.filter((c) => !seen.has(c.viewId))];
      }

      // The English text is for the API, CLI and MCP; the interface words a run with no evidence itself.
      const finishWithoutEvidence = (pipeline: PipelineContext): void => {
        if (listOnly !== true) {
          const noResultMsg =
            searchMode === "local"
              ? "No relevant evidence found in this library. Try adding papers or switching to online search."
              : "No relevant evidence found from any source. Try broadening your question or adjusting filters.";
          write("answer_delta", { text: noResultMsg });
          write("answer", { text: noResultMsg });
          updateQueryAnswer(queryId, noResultMsg);
        }
        const finalTimings = pipeline.getTimings();
        finalTimings["total"] = Date.now() - startedAt;
        finalizeQuery(queryId, { status: "done", timings: finalTimings, candidateTrace: [] });
        finishTrace(queryId, pipeline.tracer);
      };

      // Provenance: record recalled chunk counts per paper
      if (ctx.funnel != null && localCandidates.length > 0) {
        const recalledPerWork = new Map<string, number>();
        for (const c of localCandidates) {
          recalledPerWork.set(c.workId, (recalledPerWork.get(c.workId) ?? 0) + 1);
        }
        for (const [workId, count] of recalledPerWork) {
          ctx.funnel.recordRecalledChunks(workId, count);
        }
      }

      // Early stop: no full text and no qualifying abstract after all retrieval + filter relaxation
      if (localCandidates.length === 0 && metadataFallbacks.length === 0) {
        ctx.tracer.event("no_evidence", { attrs: { searchMode } });
        finishWithoutEvidence(ctx);
        return;
      }

      // Score every recalled object before choosing each paper's evidence.
      ctx.checkAbort();
      const rerankCandidates = bestViewPerObject(localCandidates);

      // Retrieval-ordered preview: the panel fills now instead of after the reranker round-trip.
      if (listOnly !== true) {
        const preview = fuseCandidates(rerankCandidates).slice(0, settings.reranker.topN);
        streamPreliminaryEvidence(preview, loadDocMetadata(preview), write);
      }

      ctx.progress.stage("reranking", "start", {
        code: "reranking",
        message: `Reranking ${rerankCandidates.length} candidates`,
        metrics: { count: rerankCandidates.length },
      });
      progress.step = "reranking";
      ctx.startTimer("reranking");
      let reranked: CandidateEvidence[];
      try {
        reranked = await rerank(judgedQuestion, rerankCandidates, signal, ctx.tracer);
      } catch (err) {
        // Reranker is optional — degrade to RRF-only ranking when unavailable
        if (err instanceof Error && err.name === "AbortError") throw err;
        // The page gets the message alone: a cause's system text names the host (12-03).
        const msg = errorText(err);
        const cause = err instanceof Error && err.cause != null ? ` (${errorText(err.cause)})` : "";
        log.warn({ module: "Reranker" }, `Reranker unavailable, using RRF-only ranking: ${msg}${cause}`);
        ctx.tracer.event("reranker_degradation", { attrs: { reason: msg } });
        notifyDegradation({
          code: "reranker_unavailable",
          message: "Reranker unavailable, results ranked by retrieval score only",
          error: msg,
        });
        reranked = rerankCandidates;
      }
      ctx.stopTimer("reranking");
      progress.timings = ctx.getTimings();

      // Apply the existing per-paper display cap to its highest reranker scores.
      // Provider-outage fallback retains the same cap with RRF ordering.
      const perPaper = fuseCandidates(reranked);
      let topK = keepCitedPapers(perPaper, citedIds, settings.reranker.topN);

      const minScore = retrievalConfig.minRerankScore;
      const beforeFilter = topK.length;
      const topKBeforeScoreFilter = topK;
      topK = topK.filter((c) => citedIds.has(c.workId) || c.rerankScore == null || c.rerankScore >= minScore);
      if (beforeFilter > topK.length && ctx.funnel != null) {
        const survivedWorkIds = new Set(topK.map((c) => c.workId));
        const droppedWorkIds = new Set(
          topKBeforeScoreFilter.filter((c) => c.rerankScore != null && c.rerankScore < minScore).map((c) => c.workId),
        );
        for (const wid of droppedWorkIds) {
          if (!survivedWorkIds.has(wid)) ctx.funnel.markBelowThreshold(wid);
        }
      }
      // The tail fills the listing up to topN after its passages and the answer's abstracts; a paper
      // whose passages are listed is not listed again by its abstract.
      const listedWorks = new Set(topK.map((c) => c.workId));
      const citedListed = topK.filter((c) => citedIds.has(c.workId)).length;
      const tailRoom = Math.max(0, settings.reranker.topN - (topK.length - citedListed) - metadataFallbacks.length);
      const listedTail = abstractTail
        .filter((entry) => entry.workId == null || !listedWorks.has(entry.workId))
        .slice(0, tailRoom)
        .map((entry) => entry.abstract);
      ctx.tracer.event("listing_funnel", {
        attrs: {
          rerankObjects: rerankCandidates.length,
          rerankPapers: paperCount(rerankCandidates),
          perPaperCap: perPaper.length,
          topN: beforeFilter,
          listed: topK.length,
          listedPapers: paperCount(topK),
          abstracts: metadataFallbacks.length,
          abstractTail: listedTail.length,
        },
      });
      if (topK.length === 0 && beforeFilter > 0) {
        ctx.tracer.event("all_below_threshold", {
          attrs: { beforeFilter, minRerankScore: minScore },
        });
      }

      if (topK.length === 0 && metadataFallbacks.length === 0) {
        ctx.tracer.event("no_evidence_after_rerank", { attrs: { searchMode, beforeFilter } });
        finishWithoutEvidence(ctx);
        return;
      }

      // ⑤ Build evidence + SSE push
      ctx.progress.stage("evidence", "start", { code: "evidence", message: "Building evidence" });
      progress.step = "evidence";

      // Every listed passage is judged, and an answer chooses from all of them (11-09: judged at once,
      // 100 take as long as 30, and ranks 31-100 hold direct passages the reranker put lower).
      const shown = topK;
      // What the answer is given, chosen before the evidence is stored so that each item records whether the
      // answer reads it and the evidence column can fold the rest: the listing's first passages in rank order,
      // with every passage of a paper the question cites, and the acquisition list's abstracts; when they come
      // to fewer than answerPassages, the tail's abstracts take the rest in rank order (11-15, user: a topic
      // the library lacks gave 16 items). The answer's abstracts come first in the listing, so the ids it
      // cites (meta-1, …) are the listing's.
      const answerEvidence = keepCitedPapers(shown, citedIds, settings.retrieval.answerPassages);
      const listedAbstracts = [...metadataFallbacks, ...listedTail];
      const answerTailRoom = Math.max(
        0,
        settings.retrieval.answerPassages -
          answerEvidence.filter((c) => !citedIds.has(c.workId)).length -
          metadataFallbacks.length,
      );
      const answerAbstracts = listedAbstracts.slice(0, metadataFallbacks.length + answerTailRoom);
      const evidenceSpan = ctx.tracer.startSpan("evidence_build", { kind: "chain", pid: PID.PIPELINE, tid: 1 });
      const docMeta = loadDocMetadata(shown);
      // The context ids of everything the answer is given; null on a list-only run, which has no answer.
      const readByAnswer =
        listOnly === true
          ? null
          : new Set([...answerEvidence.map((c) => ctxId(c.objectId)), ...answerAbstracts.map((_, i) => metaId(i))]);
      persistAndStreamEvidence(queryId, shown, docMeta, listedAbstracts, readByAnswer, citedIds, write);
      recordRunFirstEvidence(queryId, Date.now() - startedAt);
      evidenceSpan.setAttr("evidenceCount", shown.length);
      evidenceSpan.setAttr("fallbackCount", metadataFallbacks.length);
      evidenceSpan.setAttr("tailCount", listedTail.length);
      evidenceSpan.end();

      // Provenance: record evidence chunk counts back to funnel + emit aggregate event
      if (ctx.funnel != null) {
        const perWorkChunks = new Map<string, { count: number; maxScore: number }>();
        for (const c of shown) {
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
            evidenceChunkCount: shown.length,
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
      recordRunStage(queryId, "evidence", "done");

      // Stage 1 judging: in list-only mode judge every listed item; in answer mode judge the visible
      // passages given to the answer (`readByAnswer === true`) so the run finishes without waiting on
      // the collapsed unread tail (which is explained on demand via POST /api/queries/:id/explain).
      progress.step = "explaining";
      let judged = false;
      const listedCount = shown.length + listedAbstracts.length;
      const explainCount = readByAnswer != null ? readByAnswer.size : listedCount;
      const judgeGraceAc = new AbortController();
      const judging = rationale
        .explain(ctx, explainCount, {
          onlyReadByAnswer: readByAnswer != null,
          graceSignal: judgeGraceAc.signal,
        })
        .then(
          () => null,
          (err: unknown) => err,
        );
      void judging.then(() => (judged = true));

      // ⑥ Answer generation (streaming) — skip in list-only mode
      if (listOnly !== true) {
        ctx.checkAbort();
        ctx.progress.stage("answering", "start", { code: "answering", message: "Generating answer" });
        progress.step = "answering";
        progress.status = "answering";
        updateQueryStatus(queryId, "answering");

        const ansSpan = ctx.tracer.startSpan("answering", { kind: "llm", pid: PID.PIPELINE, tid: 1 });
        const systemPrompt = buildSystemPrompt(customPrompt);
        const searchContext: SearchContext = {
          searchMode,
          filters: mergedFilters,
          localPaperCount: getWorkCountForLibraries(scopeIds),
        };
        ctx.tracer.event("evidence_selection", {
          attrs: { listed: shown.length, selected: answerEvidence.length, abstracts: answerAbstracts.length },
        });
        const { prompt: userPrompt, idMap } = buildUserPrompt(
          answerEvidence,
          // The answer reads the question as asked: its @labels name the cited papers listed with it.
          { ...plan, originalQuestion: question },
          docMeta,
          answerAbstracts,
          searchContext,
          loadExtractionIssues(answerEvidence),
          citedPapers,
          preference,
        );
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
        let finishReason = "";
        let answerUsage: TokenUsage | undefined;
        ansSpan.setAttr("model", settings.llm.answer.model);
        for await (const delta of streamChat(
          systemPrompt,
          userPrompt,
          settings.llm.answer,
          answerSignal,
          (u) => {
            answerUsage = u;
            ansSpan.setAttr("input_tokens", u.inputTokens);
            ansSpan.setAttr("output_tokens", u.outputTokens);
            if (u.cachedInputTokens != null) ansSpan.setAttr("cache_read_tokens", u.cachedInputTokens);
            if (u.cacheCreationTokens != null) ansSpan.setAttr("cache_creation_tokens", u.cacheCreationTokens);
          },
          (reason) => {
            finishReason = reason;
          },
        )) {
          if (ttftMs == null && delta.length > 0) ttftMs = Date.now() - answerStartMs;
          fullAnswer += delta;
          write("answer_delta", { text: delta });
          if (fullAnswer.length - lastAnswerPersistLen >= ANSWER_PERSIST_INTERVAL) {
            updateQueryAnswer(queryId, fullAnswer);
            lastAnswerPersistLen = fullAnswer.length;
          }
        }
        if (ttftMs != null) ansSpan.setAttr("ttft_ms", ttftMs);
        ansSpan.setAttr("finish_reason", finishReason);
        ansSpan.end();
        progress.timings = ctx.getTimings();

        // If stream ended because of abort (not natural completion), don't persist truncated answer
        ctx.checkAbort();

        // An empty stream is a failure, not an answer. With hybrid thinking on, reasoning tokens can
        // use up max_tokens before any answer text and the provider ends with finish_reason "length"
        // and no content — report that instead of marking an empty answer done.
        const answerBudget = settings.llm.answer.maxTokens ?? "service default";
        const answerDetail =
          `finish_reason=${finishReason.length > 0 ? finishReason : "unknown"}, model=${settings.llm.answer.model}, ` +
          `max_tokens=${answerBudget}` +
          (answerUsage != null ? `, output_tokens=${answerUsage.outputTokens}` : "");
        if (fullAnswer.trim().length === 0) {
          log.warn({ module: "QueryExecutor" }, `Answer model returned no text (${answerDetail})`);
          throw new ProviderError(
            finishReason === "length"
              ? `Answer model returned no text: its output token budget (${answerBudget}) was used up before any answer — reduce reasoning or increase Max tokens (${answerDetail})`
              : `Answer model returned no text (${answerDetail})`,
            settings.llm.answer.provider,
            false,
            { finishReason },
          );
        }
        if (finishReason === "length") {
          log.warn(
            { module: "QueryExecutor" },
            `Answer truncated by max_tokens; ${fullAnswer.length} chars kept (${answerDetail})`,
          );
          notifyDegradation({
            code: "answer_truncated",
            message: "Answer reached the output token limit and was cut short",
          });
        }

        // Translate the LLM's short [E#] tags (and tags it wrote as words) back to canonical ctx-/meta- ids,
        // then drop any citation that still doesn't map (mistyped tag) so the UI never renders a broken chip.
        const cited = bracketBareShortTags(normalizeCitationBrackets(fullAnswer), idMap, userPrompt);
        const finalAnswer = dropUnmappedCitations(remapShortCitations(cited, idMap), validCitationIds);
        write("answer", { text: finalAnswer });
        updateQueryAnswer(queryId, finalAnswer);
        recordRunStage(queryId, "answering", "done");
        // Answered before the judge finished: the stepper moves on to it.
        if (!judged) {
          ctx.progress.stage("explaining", "progress", {
            code: "explaining",
            message: `Explaining why ${explainCount} passages are relevant`,
            metrics: { count: explainCount },
          });
        }
      }
      const graceTimer = listOnly !== true && !judged ? setTimeout(() => judgeGraceAc.abort(), 10_000) : undefined;
      let judgeFailure: unknown;
      try {
        judgeFailure = await judging;
      } finally {
        if (graceTimer != null) clearTimeout(graceTimer);
      }
      if (judgeFailure != null) throw judgeFailure;

      // Finalize
      const finalTimings = ctx.getTimings();
      finalTimings["total"] = Date.now() - startedAt;
      finalizeQuery(queryId, {
        status: "done",
        timings: finalTimings,
        candidateTrace: shown.map((c) => ({
          objectId: c.objectId,
          strategy: c.strategy,
          rrfScore: c.rrfScore,
          rerankScore: c.rerankScore ?? 0,
        })),
      });
      progress.timings = finalTimings;
      finishTrace(queryId, ctx.tracer);

      progress.status = "done";
    } catch (err) {
      rationale?.abort();
      earlyAnnSpan?.end();
      if (ctx != null) {
        ctx.stopAllTimers();
        if (err instanceof AbortError || (signal != null && signal.aborted)) {
          ctx.tracer.event("abort", { attrs: { elapsedMs: Date.now() - startedAt } });
        }
        finishTrace(queryId, ctx.tracer);
      }
      if (err instanceof AbortError || (signal != null && signal.aborted)) {
        finalizeQueryAbort(queryId);
        progress.status = "cancelled";
        // Every page following the run learns it was cancelled, not only the one that asked: the
        // closing `done` alone reads as a run that finished with nothing (a cancel from another
        // tab, the CLI or MCP). Same event as the reconnect replay of a cancelled run.
        write("status", { step: "cancelled", detail: "", reason: null });
        return; // don't re-throw — SSE handler will close cleanly
      }
      const failure = withErrorContext(err, `QuickSearch/${progress.step}`);
      setQueryError(queryId, failure.message, apiErrorCode(failure));
      progress.status = "error";
      throw failure; // Persist and broadcast the same contextual message.
    } finally {
      rationale?.abort();
      untrackProgress();
      resumeLabelling();
    }
  }); // runWithLogContext
}

function paperCount(candidates: CandidateEvidence[]): number {
  return new Set(candidates.map((c) => c.workId)).size;
}
