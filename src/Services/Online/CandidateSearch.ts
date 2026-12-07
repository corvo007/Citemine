import {
  streamSearchProviders,
  enrichPapers,
  dedup,
  applyMetadataFiltersWithRelaxation,
  annotateProvenance,
  normalizeS2Paper,
  type NormalizedPaper,
} from "@/Services/Online/SearchDispatch";
import { fillIncompleteCandidates } from "@/Services/Online/IncompleteCandidates";
import { findCoCitationPath, type CoCitationPath } from "@/Services/Online/CoCitation";
import { getS2Recommendations } from "@/Providers/Clients/SemanticScholar";
import { getSettings, searchProviderConfig } from "@/Services/Settings";
import type { LiteraturePreference, QueryPlan, QueryFilters } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID, TID_BACKGROUND } from "@/Lib/Pipeline/Tracer";
import { funnelKey, type PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { log } from "@/Lib/Logger";
import { SEARCH_DEADLINE_MS } from "@/Lib/Pipeline/PipelineConstants";
import {
  ONLINE_RELEVANCE_FLOOR,
  ABSTRACT_TAIL_RELEVANCE,
  coCitationPlan,
  compareEnrichPriority,
  recentSinceYear,
  rerankQueriesFor,
  summarizeScores,
} from "@/Lib/Query/OnlineRankScoring";
import { rankPapers } from "@/Services/Online/CandidateRanking";
import {
  emitDedupEvent,
  emitFilterEvent,
  emitRankEvent,
  summarizeProviderBatch,
} from "@/Services/Online/SearchProvenance";

/**
 * Bound for what follows the search: citation-count lookups, enrichment and the co-citation path share
 * it. 11-01–11-07, enrichment alone (before the other two): 1.9 s median over 36 searches, 9.3 s at most.
 */
const ENRICH_DEADLINE_MS = 15_000;

/** Read afresh: a stop can land while a step awaits. */
function isStopped(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export interface SearchOptions {
  /** Progress reporter for logging + SSE */
  progress?: ProgressReporter;
  signal?: AbortSignal;
  /** Truncate results to top N after ranking */
  maxResults?: number;
  /** User-specified metadata filters (year, journal, etc.) */
  filters?: QueryFilters;
  /** Whitelist of search provider names — only search these sources */
  sources?: string[];
  tracer?: Tracer;
  funnel?: PaperFunnel;
  /** Receive filter relaxation / degradation messages */
  onDegradation?: (notice: ProgressLine) => void;
  /** Receive each provider's outcome: how many results it returned, or why it failed */
  onProviderResult?: (provider: string, outcome: ProviderSearchOutcome) => void;
  /**
   * Queries the reranker scores candidates against; each is scored separately and a paper keeps
   * its best. Overrides `rerankQueriesFor(plan)`, which scores a planner plan against its faithful
   * rewrite 0 only. Callers whose queries are independent search angles (DR tool, HTTP / MCP
   * search) pass them all here.
   */
  rerankQueries?: string[];
  /** Which papers the search favors among those on topic; balanced when absent. */
  preference?: LiteraturePreference;
  /**
   * Whether the works the candidates co-cite most take the first places (default true). DR and MCP
   * searches leave it off (11-10, user): their agents pick papers from the list themselves, and every
   * search would open with the same few landmark works.
   */
  coCitationPath?: boolean;
}

export type ProviderSearchOutcome = { results: number } | { error: string };

/** The two tracks an online search acquires from, which never share a paper. */
export interface OnlineSearchTracks {
  /** Candidates by relevance and impact, past the relevance floor, at most `maxResults`. */
  ranked: NormalizedPaper[];
  /**
   * The co-citation path's works that `ranked` does not already hold, acquired on a quota of their own
   * (11-10, user): ranked first among the others they took the first relevance slots. Empty without
   * the path (DR, follow-up and MCP searches).
   */
  coCited: NormalizedPaper[];
  /**
   * Candidates ranked past `maxResults` whose relevance reaches `ABSTRACT_TAIL_RELEVANCE`, in rank
   * order and outside `coCited`: never acquired, their abstracts already in hand (11-15, user).
   */
  tail: NormalizedPaper[];
}

/**
 * Search academic databases: candidates ranked by relevance + quality, and the works the candidates
 * co-cite most as a track of their own.
 *
 * Shared by both DR search_online and the main online pipeline.
 * Optional features: S2 recommendations, metadata filters, progress reporting.
 */
export async function searchOnly(plan: QueryPlan, opts: SearchOptions = {}): Promise<OnlineSearchTracks> {
  const { progress, signal, maxResults, filters, sources, tracer, funnel, onDegradation, onProviderResult } = opts;
  const preference = opts.preference ?? "balanced";
  const rerankQueries = opts.rerankQueries ?? rerankQueriesFor(plan);
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  if (signal?.aborted === true) return { ranked: [], coCited: [], tail: [] };
  progress?.stage("search", "start", "Searching academic databases");

  const filteredProviders =
    sources != null && sources.length > 0
      ? config.searchProviders.filter((p) => sources.includes(p.provider))
      : config.searchProviders;
  const activeProviders = filteredProviders.filter((p) => p.enabled);
  // A sole provider (notably S2's multi-step WAF session) needs its configured
  // request budget. There are no faster providers whose results can replace it.
  const searchDeadlineMs =
    activeProviders.length === 1
      ? Math.max(SEARCH_DEADLINE_MS, activeProviders[0]?.timeoutMs ?? SEARCH_DEADLINE_MS)
      : SEARCH_DEADLINE_MS;
  tracer?.event("provenance:plan", {
    pid: PID.SEARCH,
    attrs: {
      coreEntities: plan.coreEntities ?? [],
      rewrites: plan.rewrites,
      sourceLanguage: plan.sourceLanguage ?? null,
      domain: plan.domain ?? null,
      cleanedQuestion: plan.cleanedQuestion,
      queryIntent: plan.queryIntent,
      fetchLimit,
      providerCount: filteredProviders.length,
    },
  });

  const seenDoi = new Map<string, NormalizedPaper>();
  const seenTitle = new Map<string, NormalizedPaper[]>();
  // Every new candidate, in arrival order. Only the search deadline closes it: a count cap here cut
  // the pool by arrival, not rank, and dropped the last source to answer (12 of 81 searches stopped
  // at 200, 11-10). The reranker scores them all, and ranking cuts once, after every signal is in.
  const allPapers: NormalizedPaper[] = [];
  let searchClosed = false;
  // Cancel still-pending providers once the deadline closes the candidate pool; otherwise serial-rewrite
  // sources (PubMed/Europe PMC, bioRxiv, arXiv, Crossref) keep running for 30-70s in the background and
  // saturate shared upstream rate limits across subsequent searches and DOI lookups.
  const searchDeadlineAc = new AbortController();
  const searchSignal = signal != null ? AbortSignal.any([signal, searchDeadlineAc.signal]) : searchDeadlineAc.signal;
  const searchStream = streamSearchProviders(
    filteredProviders,
    plan,
    fetchLimit,
    (papers, providerName, wallStartMs, durationMs, error) => {
      if (searchClosed) return;
      const tid = tracer?.allocateTid(PID.SEARCH, providerName) ?? 0;
      const span = tracer?.addCompletedSpan(`search:${providerName}`, wallStartMs, durationMs, {
        kind: "retriever",
        pid: PID.SEARCH,
        tid,
        attrs: {
          resultCount: papers.length,
          ...summarizeProviderBatch(papers, fetchLimit),
        },
      });
      if (error != null) {
        span?.setStatus("degraded");
        span?.setAttr("error", error.message);
        onDegradation?.({
          code: "source_partial_failure",
          message: `${providerName}: partial search failure: ${error.message}`,
          metrics: { source: providerName },
          error: error.message,
        });
      }
      // Seed funnel BEFORE dedup — captures pre-merge state for later analysis.
      // dedup mutates kept papers in place to merge sources arrays.
      funnel?.upsertBatch(papers);
      onProviderResult?.(providerName, error != null ? { error: error.message } : { results: papers.length });
      const novel = dedup(papers, seenDoi, seenTitle);
      progress?.provider(providerName, "done", {
        code: "provider_results",
        message: `+${novel.length} papers`,
        metrics: { count: novel.length },
      });
      allPapers.push(...novel);
    },
    (providerName, error, wallStartMs, durationMs) => {
      if (searchClosed) return;
      const message = error instanceof Error ? error.message : String(error);
      const tid = tracer?.allocateTid(PID.SEARCH, providerName) ?? 0;
      tracer
        ?.addCompletedSpan(`search:${providerName}`, wallStartMs, durationMs, {
          kind: "retriever",
          pid: PID.SEARCH,
          tid,
          attrs: { resultCount: 0, requested: fetchLimit, error: message },
        })
        .setStatus("error");
      progress?.provider(providerName, "failed", { code: "provider_failed", message: "Search failed", error: message });
      onDegradation?.({
        code: "source_failed",
        message: `${providerName}: search failed: ${message}`,
        metrics: { source: providerName },
        error: message,
      });
      onProviderResult?.(providerName, { error: message });
    },
    searchSignal,
    // Recent-first: the most-cited route reads the last three years only.
    preference === "recent" ? { sinceYear: recentSinceYear(new Date().getFullYear()) } : {},
  );

  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      searchStream.done,
      new Promise<void>((resolve) => {
        deadlineTimer = setTimeout(resolve, searchDeadlineMs);
      }),
    ]);
  } finally {
    clearTimeout(deadlineTimer);
  }
  signal?.throwIfAborted();
  searchClosed = true;
  const completedProviders = searchStream.resolved;
  if (completedProviders < searchStream.total) {
    const pendingProviders = searchStream.pending;
    const seconds = Math.round(searchDeadlineMs / 1000);
    onDegradation?.({
      code: "search_deadline",
      message: `Search deadline exceeded after ${searchDeadlineMs}ms; ${completedProviders}/${searchStream.total} providers completed`,
      metrics: { seconds, resolved: completedProviders, total: searchStream.total },
    });
    // One line per source, as for a failed source, so the reader knows which results are missing.
    for (const source of pendingProviders) {
      onDegradation?.({
        code: "source_timed_out",
        message: `${source}: no results within the ${seconds}s search deadline`,
        metrics: { source, seconds },
      });
      onProviderResult?.(source, { error: `no results within the ${seconds}s search deadline` });
    }
    tracer?.event("search_deadline", {
      pid: PID.SEARCH,
      attrs: {
        resolvedProviders: completedProviders,
        totalProviders: searchStream.total,
        pendingProviders,
        deadlineMs: searchDeadlineMs,
      },
    });
    // Suppress the AbortError rejection from searchStream.done after we intentionally stop stragglers.
    void searchStream.done.catch(() => undefined);
    const deadlineAbort = new Error(`Search deadline exceeded after ${searchDeadlineMs}ms`);
    deadlineAbort.name = "AbortError";
    searchDeadlineAc.abort(deadlineAbort);
  }
  progress?.stage("search", "progress", `Search complete: ${completedProviders}/${searchStream.total} providers`);

  // S2 recommendations on top-cited papers
  if (config.s2Recommendations === true) {
    const s2Seeds = allPapers
      .filter((p): p is typeof p & { s2Id: string } => p.s2Id != null)
      .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
      .slice(0, 5)
      .map((p) => p.s2Id);
    if (s2Seeds.length === 0) {
      tracer?.event("s2_recommendations_skip", { pid: PID.SEARCH, attrs: { reason: "no_s2_seeds" } });
    } else {
      const s2Tid = tracer?.allocateTid(PID.SEARCH, "s2_recommendations") ?? 0;
      const s2Span = tracer?.startSpan("search:s2_recommendations", {
        kind: "retriever",
        pid: PID.SEARCH,
        tid: s2Tid,
        attrs: { seedCount: s2Seeds.length, seedPaperIds: s2Seeds },
      });
      try {
        const s2Key = searchProviderConfig("semantic_scholar", config.searchProviders)?.apiKey;
        const recs = await getS2Recommendations(s2Seeds, [], 20, s2Key);
        const recPapers = recs.map(normalizeS2Paper);
        annotateProvenance(recPapers, "s2_recommendations");
        funnel?.upsertBatch(recPapers);
        const novel = dedup(recPapers, seenDoi, seenTitle);
        allPapers.push(...novel);
        s2Span?.setAttr("resultCount", novel.length);
        for (const [k, v] of Object.entries(summarizeProviderBatch(recPapers, 20))) {
          s2Span?.setAttr(k, v);
        }
        s2Span?.end();
        if (novel.length > 0) {
          progress?.provider("s2_recommendations", "done", {
            code: "provider_results",
            message: `+${novel.length} papers`,
            metrics: { count: novel.length },
          });
        }
      } catch (err) {
        s2Span?.setStatus("error");
        s2Span?.end();
        log.warn({ module: "Library" }, `S2 recommendations failed: ${err}`);
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/strict-boolean-expressions -- aborted is mutable across await boundaries
  if (signal?.aborted) return { ranked: [], coCited: [], tail: [] };

  const funnelRaw = allPapers.length;
  // Each batch was deduped as it arrived; a second pass over the same keys found nothing more.
  const dedupedPapers = allPapers;
  const funnelDeduped = dedupedPapers.length;
  if (funnel != null) emitDedupEvent(tracer, funnel, allPapers, dedupedPapers);

  // S2 lookup and journal quality each retry with their own timeouts, so nothing bounded the whole step
  const enrichDeadline = AbortSignal.timeout(ENRICH_DEADLINE_MS);
  const enrichSignal = signal != null ? AbortSignal.any([signal, enrichDeadline]) : enrichDeadline;
  // The second ranking path, looked up while the candidates are enriched; it never rejects, so a stop
  // during enrichment leaves no unhandled rejection behind.
  const coCitation = findCoCitationPath(
    // Best first, as the enrichment takes them: a source paying a request per paper reads only the first.
    [...dedupedPapers].sort(compareEnrichPriority),
    opts.coCitationPath === false
      ? { limit: 0, pool: 0, sinceYear: null }
      : coCitationPlan(preference, new Date().getFullYear()),
    enrichSignal,
  ).then(
    (path): CoCitationPath | { error: unknown } => path,
    (error: unknown) => ({ error }),
  );
  // Citation counts and abstracts first, for every candidate: the cap below sorts on counts, ranking
  // reads both (the reranker scores title + abstract), and a listed candidate is shown by its abstract.
  const withoutAbstract = (): number => dedupedPapers.filter((p) => p.abstract == null).length;
  const lookupSpan = tracer?.startSpan("candidate_lookup", {
    kind: "tool",
    pid: PID.SEARCH,
    tid: TID_BACKGROUND,
    attrs: { candidates: dedupedPapers.length, withoutAbstractBefore: withoutAbstract() },
  });
  try {
    await fillIncompleteCandidates(dedupedPapers, config.searchProviders, enrichSignal);
  } catch (err) {
    if (!enrichDeadline.aborted || isStopped(signal)) {
      lookupSpan?.setStatus("error");
      throw err;
    }
    lookupSpan?.setStatus("degraded");
    log.warn(
      { module: "Search" },
      `Citation counts and abstracts stopped at the ${ENRICH_DEADLINE_MS} ms deadline: ${String(err)}`,
    );
  } finally {
    lookupSpan?.setAttr("withoutAbstractAfter", withoutAbstract());
    lookupSpan?.end();
  }

  // Pre-rank cap: only enrich the top candidates by cheap signals (provider consensus, recency,
  // citations). This avoids enriching 150+ papers when only ~10 will be acquired.
  // Exception: when user set quality filters, all papers need quality data for accurate filtering.
  const hasQualityFilter =
    filters?.minImpactFactor !== undefined ||
    filters?.maxSciQuartile !== undefined ||
    filters?.minSourceQuality !== undefined ||
    filters?.excludeWarned === true;
  const enrichCap = Math.max(50, (maxResults ?? 10) * 5);
  let papersToEnrich: NormalizedPaper[];
  if (!hasQualityFilter && dedupedPapers.length > enrichCap) {
    dedupedPapers.sort(compareEnrichPriority);
    papersToEnrich = dedupedPapers.slice(0, enrichCap);
  } else {
    papersToEnrich = dedupedPapers;
  }

  const enrichSpan = tracer?.startSpan("enrich", {
    kind: "tool",
    pid: PID.SEARCH,
    tid: TID_BACKGROUND,
    attrs: { paperCount: papersToEnrich.length, totalDeduped: dedupedPapers.length, enrichCap },
  });
  try {
    await enrichPapers(papersToEnrich, config.searchProviders, enrichSignal);
  } catch (err) {
    if (!enrichDeadline.aborted || isStopped(signal)) {
      enrichSpan?.setStatus("error");
      throw err;
    }
    // Ranking works without the missing journal data; the papers keep what was filled in time
    enrichSpan?.setStatus("degraded");
    log.warn({ module: "Search" }, `Enrichment stopped at its ${ENRICH_DEADLINE_MS} ms deadline: ${String(err)}`);
  } finally {
    enrichSpan?.end();
  }
  // What the path adds to a search: how long ranking waits for it once enrichment is done.
  const coCitationWaitStart = Date.now();
  const coCitationOutcome = await coCitation;
  log.info({ module: "Search" }, `Co-citation path ready ${Date.now() - coCitationWaitStart} ms after enrichment`);
  let coCitationPath: NormalizedPaper[] = [];
  if ("error" in coCitationOutcome) {
    if (isStopped(signal)) throw coCitationOutcome.error;
    log.warn({ module: "Search" }, `Co-citation path skipped: ${String(coCitationOutcome.error)}`);
  } else {
    coCitationPath = coCitationOutcome.ranked;
    funnel?.upsertBatch(coCitationOutcome.added);
    dedupedPapers.push(...coCitationOutcome.added);
    // Works the path brings in arrive after enrichment; their journal quality is filled here, within
    // the same deadline, for ranking among path works and for the quality tier their abstract carries.
    if (coCitationOutcome.added.length > 0) {
      try {
        await enrichPapers(coCitationOutcome.added, config.searchProviders, enrichSignal);
      } catch (err) {
        if (!enrichDeadline.aborted || isStopped(signal)) throw err;
        log.warn({ module: "Search" }, `Co-citation works left unenriched at the ${ENRICH_DEADLINE_MS} ms deadline`);
      }
    }
  }
  funnel?.refreshQualityFlags(dedupedPapers);
  progress?.stage("search", "progress", `Found ${dedupedPapers.length} papers`);

  // Metadata filters (user-specified year, journal, etc.)
  const filteredPapers =
    filters != null
      ? applyMetadataFiltersWithRelaxation(dedupedPapers, filters, (notice) => {
          progress?.stage("search", "progress", notice);
          onDegradation?.(notice);
        })
      : dedupedPapers;
  const funnelFiltered = filteredPapers.length;
  if (funnel != null) {
    const filteredKeys = new Set(filteredPapers.map((p) => funnelKey(p)));
    for (const p of dedupedPapers) {
      if (!filteredKeys.has(funnelKey(p))) funnel.markFilteredOut(p);
    }
    emitFilterEvent(tracer, dedupedPapers, filteredPapers);
  }

  if (filteredPapers.length === 0) {
    progress?.report({
      level: "stage",
      stage: "funnel",
      status: "done",
      message: `Funnel: ${funnelRaw} raw → ${funnelDeduped} deduped → ${funnelFiltered} filtered → 0 ranked`,
      metrics: { raw: funnelRaw, deduped: funnelDeduped, filtered: funnelFiltered, ranked: 0 },
    });
    return { ranked: [], coCited: [], tail: [] };
  }

  // Rank by relevance + quality
  progress?.stage("filter", "start", `Ranking ${filteredPapers.length} papers by relevance + quality`);
  const rerankerConfig = getSettings().reranker;
  const rankSpan = tracer?.startSpan("reranker_scoring", {
    kind: "reranker",
    pid: PID.SEARCH,
    tid: TID_BACKGROUND,
    attrs: {
      candidateCount: filteredPapers.length,
      model: rerankerConfig.model,
      queryCount: rerankQueries.length,
      queries: rerankQueries,
    },
  });
  let ranked: NormalizedPaper[];
  const topCandidates = maxResults ?? filteredPapers.length;
  // Raw reranker probability per paper (null when the reranker failed), for the acquisition floor.
  const rawRelevance = new Map<NormalizedPaper, number | null>();
  const coCitationRank = new Map(coCitationPath.map((p, i) => [p, i + 1]));
  try {
    if (filteredPapers.length > 1) {
      ranked = await rankPapers(
        filteredPapers,
        rerankQueries,
        signal,
        progress,
        (entries) => {
          for (const e of entries) rawRelevance.set(e.paper, e.relevanceScore);
          if (funnel != null) {
            for (const e of entries) {
              funnel.recordRankScores(
                e.paper,
                e.relevanceScore ?? 0,
                e.qualityScore,
                e.finalScore,
                e.rankPosition,
                topCandidates,
              );
            }
            emitRankEvent(tracer, entries, topCandidates);
          }
        },
        { coCitationRank, preference },
      );
    } else {
      ranked = filteredPapers;
    }
    const probabilities = ranked.map((p) => rawRelevance.get(p)).filter((p): p is number => p != null);
    if (probabilities.length > 0) {
      const summary = summarizeScores(probabilities);
      rankSpan?.setAttr("scoreMin", summary.min);
      rankSpan?.setAttr("scoreMedian", summary.median);
      rankSpan?.setAttr("scoreMax", summary.max);
      // Acquisition floor: a pool where nothing reaches the floor downloads nothing.
      const kept = ranked.filter((p) => (rawRelevance.get(p) ?? 0) >= ONLINE_RELEVANCE_FLOOR);
      const belowFloor = ranked.length - kept.length;
      rankSpan?.setAttr("belowFloor", belowFloor);
      if (belowFloor > 0) {
        log.debug(
          { module: "Search" },
          `${belowFloor}/${ranked.length} papers below relevance floor ${ONLINE_RELEVANCE_FLOOR} (max p=${summary.max.toFixed(3)}), dropped`,
        );
      }
      ranked = kept;
    }
    rankSpan?.setAttr("outputCount", ranked.length);
  } catch (err) {
    rankSpan?.setStatus("error");
    throw err;
  } finally {
    rankSpan?.end();
  }

  const result = maxResults != null && ranked.length > maxResults ? ranked.slice(0, maxResults) : ranked;
  // The co-citation path is its own evidence of relevance (the reranker gave Granovetter 1973 0.04 for
  // job search), so its works skip the floor; one relevance already took stays there, not in both.
  const inRanked = new Set(result);
  const passedFilters = new Set(filteredPapers);
  const coCited = coCitationPath.filter((p) => passedFilters.has(p) && !inRanked.has(p));
  const inCoCited = new Set(coCited);
  const tail = ranked
    .slice(result.length)
    .filter((p) => !inCoCited.has(p) && (rawRelevance.get(p) ?? 0) >= ABSTRACT_TAIL_RELEVANCE);
  progress?.report({
    level: "stage",
    stage: "funnel",
    status: "done",
    message: `Funnel: ${funnelRaw} raw → ${funnelDeduped} deduped → ${funnelFiltered} filtered → ${result.length} ranked + ${coCited.length} co-cited, ${tail.length} more by abstract`,
    metrics: {
      raw: funnelRaw,
      deduped: funnelDeduped,
      filtered: funnelFiltered,
      ranked: result.length,
      coCited: coCited.length,
      tail: tail.length,
    },
  });

  return { ranked: result, coCited, tail };
}
