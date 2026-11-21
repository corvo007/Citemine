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
import { getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem } from "@/Services/Ingestion/IngestionPipeline";
import { prewarmOcr } from "@/Services/Ingestion/OCR";
import { runEmbedFlusher } from "@/Services/Ingestion/EmbedFlusher";
import { cleanupLanceDbForWorks, cleanupFailedWork } from "@/Services/Ingestion/Ingestion";
import { getWorkEmbeddingStatus } from "@/Services/Ingestion/IngestionRepository";
import { db } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { BoundedQueue } from "@/Lib/Concurrency/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { LiteraturePreference, QueryPlan, QueryFilters } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID, TID_BACKGROUND } from "@/Lib/Pipeline/Tracer";
import { funnelKey, type PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { NotFoundError, InternalError } from "@/Lib/Errors/ApiError";
import { getLibrary } from "@/Services/Library/Management";
import { log } from "@/Lib/Logger";
import { SEARCH_DEADLINE_MS, ACQUISITION_CONCURRENCY } from "@/Lib/Pipeline/PipelineConstants";
import { getRerankerProvider } from "@/Services/ProviderInstances";
import pMap from "p-map";
import {
  ONLINE_RELEVANCE_FLOOR,
  ABSTRACT_TAIL_RELEVANCE,
  coCitationPlan,
  combinedRankScore,
  compareEnrichPriority,
  dedupeQueries,
  maxRelevancePerDocument,
  paperQualityScore,
  recentSinceYear,
  rerankQueriesFor,
  summarizeScores,
} from "@/Lib/Query/OnlineRankScoring";

// ── Global Candidate Cache ─────────────────────────────────
// Lives until daemon restart. search_online / references / similar store results here;
// ingest_papers retrieves by candidateId — no identifier resolution needed.

import { randomBytes } from "node:crypto";
import { BoundedMap } from "@/Lib/Concurrency/BoundedMap";

const candidateStore = new BoundedMap<string, NormalizedPaper>(2000);
/**
 * Bound for what follows the search: citation-count lookups, enrichment and the co-citation path share
 * it. 11-01–11-07, enrichment alone (before the other two): 1.9 s median over 36 searches, 9.3 s at most.
 */
const ENRICH_DEADLINE_MS = 15_000;

/** Read afresh: a stop can land while a step awaits. */
function isStopped(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** Cache papers and return candidateId → paper mapping. */
export function cacheCandidates(papers: NormalizedPaper[]): Map<string, NormalizedPaper> {
  const result = new Map<string, NormalizedPaper>();
  for (const p of papers) {
    const id = `cand-${randomBytes(4).toString("hex")}`;
    candidateStore.set(id, p);
    result.set(id, p);
  }
  return result;
}

/** Retrieve cached NormalizedPaper by candidateId. */
export function getCachedCandidate(id: string): NormalizedPaper | undefined {
  return candidateStore.get(id);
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
  const searchStream = streamSearchProviders(
    filteredProviders,
    plan,
    fetchLimit,
    (papers, providerName, wallStartMs, durationMs, error) => {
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
      // A source answering after the deadline is reported, but its papers no longer join the pool.
      if (searchClosed) return;
      const novel = dedup(papers, seenDoi, seenTitle);
      progress?.provider(providerName, "done", {
        code: "provider_results",
        message: `+${novel.length} papers`,
        metrics: { count: novel.length },
      });
      allPapers.push(...novel);
    },
    (providerName, error, wallStartMs, durationMs) => {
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
    signal,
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
  if (searchStream.resolved < searchStream.total) {
    const seconds = Math.round(searchDeadlineMs / 1000);
    onDegradation?.({
      code: "search_deadline",
      message: `Search deadline exceeded after ${searchDeadlineMs}ms; ${searchStream.resolved}/${searchStream.total} providers completed`,
      metrics: { seconds, resolved: searchStream.resolved, total: searchStream.total },
    });
    // One line per source, as for a failed source, so the reader knows which results are missing.
    for (const source of searchStream.pending) {
      onDegradation?.({
        code: "source_timed_out",
        message: `${source}: no results within the ${seconds}s search deadline`,
        metrics: { source, seconds },
      });
    }
    tracer?.event("search_deadline", {
      pid: PID.SEARCH,
      attrs: {
        resolvedProviders: searchStream.resolved,
        totalProviders: searchStream.total,
        pendingProviders: searchStream.pending,
        deadlineMs: searchDeadlineMs,
      },
    });
  }
  searchClosed = true;
  progress?.stage("search", "progress", `Search complete: ${searchStream.resolved}/${searchStream.total} providers`);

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
        const s2Config = config.searchProviders.find((p) => p.provider === "semantic_scholar");
        const s2Key = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;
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

// ── Paper ranking (relevance + quality) ─────────────────────

/** Reranker calls in flight at once when several queries are scored. */
const RERANK_QUERY_CONCURRENCY = 2;

export interface RankedScoreEntry {
  paper: NormalizedPaper;
  /** Raw reranker probability [0, 1], the max over the scored queries; null when reranker unavailable */
  relevanceScore: number | null;
  /** paperQualityScore output [0, 1] */
  qualityScore: number;
  /**
   * In logit space: `logit(min(relevance, ceiling)) + gate(relevance) × QUALITY_WEIGHT × quality`
   * (see `Lib/OnlineRankScoring.ts`), or qualityScore alone if no reranker.
   */
  finalScore: number;
  /** 1-based rank in the FULL sorted list */
  rankPosition: number;
  /** 1-based rank on the co-citation path, for the trace; null when the paper is not on it */
  coCitationRank: number | null;
}

/**
 * Rank papers by combined relevance (reranker) + quality (bibliometric).
 *
 * Each query is scored separately against `title. abstract` and a paper keeps its best
 * probability, so a list of search angles is OR-combined without the reranker ever seeing a
 * joined prompt. Falls back to quality-only if the reranker fails (never on abort).
 *
 * Optional `onScored` callback receives the per-paper score breakdown after sort. The co-citation path
 * (`Services/Online/CoCitation.ts`) does not move papers here: its works are a track of their own.
 */
export async function rankPapers(
  papers: NormalizedPaper[],
  queries: string[],
  signal?: AbortSignal,
  progress?: ProgressReporter,
  onScored?: (entries: readonly RankedScoreEntry[]) => void,
  options: {
    /** Works on the co-citation path and their rank on it, recorded in the trace. */
    coCitationRank?: ReadonlyMap<NormalizedPaper, number>;
    preference?: LiteraturePreference;
  } = {},
): Promise<NormalizedPaper[]> {
  const coCitationRank = options.coCitationRank ?? new Map<NormalizedPaper, number>();
  const rerankQueries = dedupeQueries(queries);
  if (rerankQueries.length === 0) throw new InternalError("rankPapers needs at least one non-empty query");
  const currentYear = new Date().getFullYear();

  // Try reranker for relevance scoring
  let relevanceScores: number[] | null = null;
  try {
    const documents = papers.map((p) => {
      const parts = [p.title];
      if (p.abstract != null) parts.push(p.abstract);
      return parts.join(". ");
    });
    const rerankStart = Date.now();
    const provider = getRerankerProvider();
    const perQuery = await pMap(rerankQueries, (query) => provider.rerank(query, documents, signal), {
      concurrency: RERANK_QUERY_CONCURRENCY,
      signal,
    });
    relevanceScores = maxRelevancePerDocument(perQuery, documents.length);
    const rerankMs = Date.now() - rerankStart;
    const { min, median, max } = summarizeScores(relevanceScores);
    progress?.report({
      level: "stage",
      stage: "reranker",
      status: "done",
      message: `Reranker: ${papers.length} papers × ${rerankQueries.length} queries, ${rerankMs}ms, scores ${min.toFixed(3)}/${median.toFixed(3)}/${max.toFixed(3)}`,
      metrics: { inputCount: papers.length, durationMs: rerankMs, minScore: min, medianScore: median, maxScore: max },
    });
  } catch (err) {
    if (signal?.aborted === true) throw err;
    // Logged as well: DR, MCP and scripts pass no progress, and 11-10 evaluations ran 23 minutes on
    // impact alone (SiliconFlow balance out, 402) with nothing in the log.
    log.warn({ module: "Search" }, `Reranker failed; ranking on impact alone, no relevance floor: ${String(err)}`);
    progress?.report({
      level: "stage",
      stage: "reranker",
      status: "failed",
      message: `Reranker failed, quality-only fallback`,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const scored = papers.map((p, i) => {
    const qScore = paperQualityScore(p, currentYear, options.preference);
    const relevance = relevanceScores?.[i] ?? null;
    if (relevance != null) {
      return { paper: p, score: combinedRankScore(relevance, qScore), relevance, qScore };
    }
    return { paper: p, score: qScore, relevance, qScore };
  });

  scored.sort((a, b) => b.score - a.score);
  const order = scored;

  // Log top candidates for debugging ranking decisions
  for (const [i, s] of order.slice(0, 15).entries()) {
    const path = coCitationRank.get(s.paper);
    log.debug(
      { module: "Search" },
      `rank #${i + 1}: score=${s.score.toFixed(3)} p=${s.relevance?.toFixed(3) ?? "n/a"} qual=${s.qScore.toFixed(3)}${path != null ? ` co-cited #${path}` : ""} | ${s.paper.title.slice(0, 70)}`,
    );
  }

  if (onScored != null) {
    const entries: RankedScoreEntry[] = order.map((s, i) => ({
      paper: s.paper,
      relevanceScore: s.relevance,
      qualityScore: s.qScore,
      finalScore: s.score,
      rankPosition: i + 1,
      coCitationRank: coCitationRank.get(s.paper) ?? null,
    }));
    onScored(entries);
  }

  return order.map((s) => s.paper);
}

/**
 * Ingest a set of pre-searched NormalizedPapers into a library.
 * Used by DR ingest_papers tool after agent selects candidates.
 */
export async function ingestPapers(
  papers: NormalizedPaper[],
  libraryId: string,
  onProgress?: (line: ProgressLine) => void,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<{
  ingested: string[];
  skipped: string[];
  /** Kept in the library with metadata and abstract only: no body is indexed. */
  abstractOnly: Array<{ workId: string; title: string; doi: string | null; reason: string }>;
  failed: Array<{ title: string; doi: string | null; reason: string }>;
  embedFailed?: boolean;
  embedError?: string;
}> {
  // Overall 5-minute timeout: prevents pipeline deadlock under high concurrency
  // (20+ DR agents sharing embedding API + LanceDB write lock).
  const INGEST_TIMEOUT_MS = 300_000;
  const timeoutSignal = AbortSignal.timeout(INGEST_TIMEOUT_MS);
  const effectiveSignal = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const settings = getSettings();
  prewarmOcr(); // while the papers download
  const config = settings.onlineSearch;
  const embedBatchSize = settings.embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(embedBatchSize * 3);
  const embedDone = runEmbedFlusher(embedQueue, embedBatchSize);
  let ingested: string[] = [];
  const skipped: string[] = [];
  const abstractOnly: Array<{ workId: string; title: string; doi: string | null; reason: string }> = [];
  const failed: Array<{ title: string; doi: string | null; reason: string }> = [];
  const paperTidMap = new Map<string, number>();

  const acqConfig: AcquisitionConfig = {
    fullText: config.fullText,
    fullTextProviders: config.fullTextProviders,
    pdfSourceProviders: config.pdfSourceProviders,
    downloadProviders: config.downloadProviders,
    acquisitionMode: config.acquisitionMode,
    fulltextConcurrency: config.initialConcurrency,
    downloadConcurrency: config.initialConcurrency,
    pMapConcurrency: ACQUISITION_CONCURRENCY,
    tracer,
    paperTidMap,
  };

  await acquirePapers(
    papers,
    libraryId,
    acqConfig,
    async (item) => {
      const result = await ingestSingleItem(item, {
        ocrSem,
        embedQueue,
        libraryId,
        signal: effectiveSignal,
        tracer,
        paperTidMap,
      });
      if (result.status === "ingested") {
        ingested.push(result.workId);
        onProgress?.({
          code: "papers_ingested",
          message: `Ingested ${ingested.length}/${papers.length}`,
          metrics: { ingested: ingested.length, total: papers.length },
        });
      } else if (result.status === "duplicate") {
        skipped.push(result.workId);
      } else if (result.status === "abstract-only") {
        abstractOnly.push({
          workId: result.workId,
          title: item.input.metadata?.title ?? "Untitled",
          doi: item.input.metadata?.doi ?? null,
          reason: "the fetched text has no article body",
        });
      }
    },
    (paper, reason, retainedWorkId) => {
      if (retainedWorkId != null) {
        abstractOnly.push({
          workId: retainedWorkId,
          title: paper.title,
          doi: paper.doi,
          reason: `no full text: ${reason}`,
        });
      } else {
        failed.push({ title: paper.title, doi: paper.doi, reason });
      }
    },
    effectiveSignal,
    (workId) => skipped.push(workId),
  );

  embedQueue.close();
  const embed = await embedDone;
  const embedFailed = !embed.ok;
  const embedError = embed.ok ? undefined : embed.error.message;
  if (embed.ok) {
    onProgress?.({
      code: "embedding_done",
      message: `Embedding done: ${embed.data.totalEmbeddings} vectors in ${embed.data.batches} batches`,
      metrics: { vectors: embed.data.totalEmbeddings, batches: embed.data.batches },
    });
  } else {
    onProgress?.({ code: "embedding_failed", message: `Embedding failed: ${embedError}`, error: embedError });
    const failedIds = ingested.filter((id) => getWorkEmbeddingStatus(id) !== "ready");
    if (failedIds.length > 0) {
      await cleanupLanceDbForWorks(failedIds);
      for (const id of failedIds) cleanupFailedWork(id);
    }
    ingested = ingested.filter((id) => !failedIds.includes(id));
  }

  return { ingested, skipped, abstractOnly, failed, embedFailed, embedError };
}

/**
 * Tag a paper with a library. No data copy — papers are globally unique,
 * libraries are tags (junction table). Returns false when the library already held it.
 */
export function addPaperToLibrary(sourceWorkId: string, targetLibraryId: string): boolean {
  if (!/^[\w-]+$/.test(sourceWorkId)) throw new InternalError("Invalid sourceWorkId format");
  getLibrary(targetLibraryId);
  const source = db.select({ id: works.id }).from(works).where(eq(works.id, sourceWorkId)).get();
  if (source == null) throw new NotFoundError(`Source work not found: ${sourceWorkId}`);

  const result = db
    .insert(libraryWorks)
    .values({ libraryId: targetLibraryId, workId: sourceWorkId })
    .onConflictDoNothing()
    .run();
  return result.changes > 0;
}

// ── Provenance gate events ────────────────────────────────────

/** byProvider counter — multi-count semantics: papers with sources=["a","b"] count for both. */
function countByProvider(
  papers: readonly NormalizedPaper[],
  pickSources: (p: NormalizedPaper) => string[] | undefined,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const p of papers) {
    for (const s of pickSources(p) ?? []) {
      counts[s] = (counts[s] ?? 0) + 1;
    }
  }
  return counts;
}

function emitDedupEvent(
  tracer: Tracer | undefined,
  _funnel: PaperFunnel,
  raw: readonly NormalizedPaper[],
  deduped: readonly NormalizedPaper[],
): void {
  // Funnel entries were pre-seeded in onBatch callbacks (before dedup). dedup
  // calls mergeProvenance on kept winners in-place, so funnel entries already have
  // merged sources — no need to re-seed here.
  const uniqueByProvider: Record<string, number> = {};
  for (const p of deduped) {
    const only = p.sources?.[0];
    if (p.sources?.length === 1 && only != null) {
      uniqueByProvider[only] = (uniqueByProvider[only] ?? 0) + 1;
    }
  }
  const overlap = deduped.filter((p) => (p.sources?.length ?? 0) >= 2).length;
  tracer?.event("provenance:dedup", {
    pid: PID.SEARCH,
    attrs: {
      rawCount: raw.length,
      uniqueCount: deduped.length,
      byProviderMultiCount: countByProvider(deduped, (p) => p.sources),
      uniqueByProvider,
      duplicateOverlapCount: overlap,
    },
  });
}

function emitFilterEvent(
  tracer: Tracer | undefined,
  before: readonly NormalizedPaper[],
  after: readonly NormalizedPaper[],
): void {
  if (tracer == null) return;
  const afterKeys = new Set(after.map((p) => p.doi ?? p.title));
  let filteredByYear = 0;
  let filteredByQuality = 0;
  let filteredByOther = 0;
  for (const p of before) {
    if (afterKeys.has(p.doi ?? p.title)) continue;
    if (p.quality !== undefined) filteredByQuality++;
    else if (p.year != null) filteredByYear++;
    else filteredByOther++;
  }
  tracer.event("provenance:filter", {
    pid: PID.SEARCH,
    attrs: {
      before: before.length,
      after: after.length,
      filteredOutCount: before.length - after.length,
      filteredOutByYear: filteredByYear,
      filteredOutByQuality: filteredByQuality,
      filteredOutByOther: filteredByOther,
      byProviderMultiCount: countByProvider(after, (p) => p.sources),
    },
  });
}

function emitRankEvent(tracer: Tracer | undefined, entries: readonly RankedScoreEntry[], topCandidates: number): void {
  if (tracer == null) return;
  const inTopN = entries.filter((e) => e.rankPosition <= topCandidates);
  // Per-provider average relevance + quality (multi-count). null relevance treated as 0.
  const acc: Record<string, { rSum: number; qSum: number; count: number }> = {};
  for (const e of inTopN) {
    for (const s of e.paper.sources ?? []) {
      const a = acc[s] ?? { rSum: 0, qSum: 0, count: 0 };
      a.rSum += e.relevanceScore ?? 0;
      a.qSum += e.qualityScore;
      a.count++;
      acc[s] = a;
    }
  }
  const averageRelevanceByProvider: Record<string, number> = {};
  const averageQualityByProvider: Record<string, number> = {};
  for (const [s, a] of Object.entries(acc)) {
    averageRelevanceByProvider[s] = a.count > 0 ? +(a.rSum / a.count).toFixed(4) : 0;
    averageQualityByProvider[s] = a.count > 0 ? +(a.qSum / a.count).toFixed(4) : 0;
  }
  tracer.event("provenance:rank", {
    pid: PID.SEARCH,
    attrs: {
      inputCount: entries.length,
      topNCount: inTopN.length,
      topCandidates,
      coCitedInTopN: inTopN.filter((e) => e.coCitationRank != null).length,
      byProviderInTopN: countByProvider(
        inTopN.map((e) => e.paper),
        (p) => p.sources,
      ),
      averageRelevanceByProvider,
      averageQualityByProvider,
    },
  });
}

// ── Provenance span attribute helpers ─────────────────────────

/** Build provider-batch summary for `search:<provider>` span attrs. */
function summarizeProviderBatch(papers: NormalizedPaper[], requested: number): Record<string, unknown> {
  const dois: string[] = [];
  let withAbstract = 0;
  let withDoi = 0;
  let withFulltextUrl = 0;
  const yearBuckets = {
    ">2024": 0,
    "2020-2024": 0,
    "2015-2019": 0,
    "2010-2014": 0,
    "<2010": 0,
    unknown: 0,
  };
  for (const p of papers) {
    if (p.doi != null) {
      dois.push(p.doi);
      withDoi++;
    }
    if (p.abstract != null && p.abstract.length > 0) withAbstract++;
    if (p.pdfUrl != null || p.landingPageUrl != null) withFulltextUrl++;
    const y = p.year;
    if (y == null) yearBuckets["unknown"]++;
    else if (y > 2024) yearBuckets[">2024"]++;
    else if (y >= 2020) yearBuckets["2020-2024"]++;
    else if (y >= 2015) yearBuckets["2015-2019"]++;
    else if (y >= 2010) yearBuckets["2010-2014"]++;
    else yearBuckets["<2010"]++;
  }
  return {
    dois,
    requested,
    returned: papers.length,
    withAbstract,
    withDoi,
    withFulltextUrl,
    yearHistogram: yearBuckets,
  };
}
