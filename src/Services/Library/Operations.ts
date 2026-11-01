import {
  streamSearchProviders,
  enrichPapers,
  dedup,
  deduplicateByDoi,
  applyMetadataFiltersWithRelaxation,
  annotateProvenance,
  normalizeS2Paper,
  type NormalizedPaper,
} from "@/Services/Online/SearchDispatch";
import { getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem } from "@/Services/Ingestion/IngestionPipeline";
import { runEmbedFlusher } from "@/Services/Ingestion/EmbedFlusher";
import { cleanupLanceDbForWorks, cleanupFailedWork } from "@/Services/Ingestion/Ingestion";
import { getWorkEmbeddingStatus } from "@/Services/Ingestion/IngestionRepository";
import { db } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { QueryPlan, QueryFilters } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID, TID_BACKGROUND } from "@/Lib/Pipeline/Tracer";
import { funnelKey, type PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { NotFoundError, InternalError, BadRequestError } from "@/Lib/ApiError";
import { getLibrary } from "@/Services/Library/Management";
import { log } from "@/Lib/Logger";
import { SEARCH_DEADLINE_MS, ACQUISITION_CONCURRENCY } from "@/Lib/Pipeline/PipelineConstants";
import { getRerankerProvider } from "@/Services/ProviderInstances";

// ── Global Candidate Cache ─────────────────────────────────
// Lives until daemon restart. search_online / references / similar store results here;
// ingest_papers retrieves by candidateId — no identifier resolution needed.

import { randomBytes } from "node:crypto";
import { BoundedMap } from "@/Lib/BoundedMap";

const candidateStore = new BoundedMap<string, NormalizedPaper>(2000);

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
}

export type ProviderSearchOutcome = { results: number } | { error: string };

/**
 * Sources an agent names (MCP or Deep Research search_online) must be enabled in the settings: with a
 * disabled one, nothing was left to search and the call failed as a retryable 503 "No enabled search
 * providers". Throws a 400 that names the enabled sources. Quick search's domain whitelist is not
 * checked: it names every source its domain suits, and searchOnly keeps the enabled ones.
 */
export function checkRequestedSources(sources: string[] | undefined): void {
  if (sources == null || sources.length === 0) return;
  const enabled = getSettings()
    .onlineSearch.searchProviders.filter((p) => p.enabled)
    .map((p) => p.provider);
  const unusable = sources.filter((source) => !enabled.some((provider) => provider === source));
  if (unusable.length === 0) return;
  throw new BadRequestError(
    `${unusable.join(", ")} ${unusable.length === 1 ? "is" : "are"} not enabled in CiteMine's settings. Enabled sources: ${enabled.join(", ")}. Name some of these, or leave sources out to search them all.`,
    { unusable, enabled },
  );
}

/**
 * Search academic databases — returns NormalizedPaper[] ranked by relevance + quality.
 *
 * Shared by both DR search_online and the main online pipeline.
 * Optional features: S2 recommendations, metadata filters, progress reporting.
 */
export async function searchOnly(plan: QueryPlan, opts: SearchOptions = {}): Promise<NormalizedPaper[]> {
  const { progress, signal, maxResults, filters, sources, tracer, funnel, onDegradation, onProviderResult } = opts;
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  if (signal?.aborted === true) return [];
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
  const seenTitle = new Map<string, NormalizedPaper>();
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);
  const pushPromises: Promise<boolean>[] = [];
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
      const novel = dedup(papers, seenDoi, seenTitle);
      progress?.provider(providerName, "done", {
        code: "provider_results",
        message: `+${novel.length} papers`,
        metrics: { count: novel.length },
      });
      for (const p of novel) pushPromises.push(paperQueue.push(p, signal));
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
  paperQueue.close();
  await Promise.allSettled(pushPromises);
  progress?.stage("search", "progress", `Search complete: ${searchStream.resolved}/${searchStream.total} providers`);

  const allPapers = paperQueue.drain(paperQueue.length);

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
  if (signal?.aborted) return [];

  const funnelRaw = allPapers.length;
  const dedupedPapers = deduplicateByDoi(allPapers);
  const funnelDeduped = dedupedPapers.length;
  if (funnel != null) emitDedupEvent(tracer, funnel, allPapers, dedupedPapers);

  // Pre-rank cap: only enrich the top candidates by cheap signals (citationCount).
  // This avoids enriching 150+ papers when only ~10 will be acquired.
  // Exception: when user set quality filters, all papers need quality data for accurate filtering.
  const hasQualityFilter =
    filters?.minImpactFactor !== undefined ||
    filters?.maxSciQuartile !== undefined ||
    filters?.minSourceQuality !== undefined ||
    filters?.excludeWarned === true;
  const enrichCap = Math.max(50, (maxResults ?? 10) * 5);
  let papersToEnrich: NormalizedPaper[];
  if (!hasQualityFilter && dedupedPapers.length > enrichCap) {
    dedupedPapers.sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0));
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
    await enrichPapers(papersToEnrich, config.searchProviders, signal);
  } catch (err) {
    enrichSpan?.setStatus("error");
    throw err;
  } finally {
    enrichSpan?.end();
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
    return [];
  }

  // Rank by relevance + quality
  const queries = [plan.cleanedQuestion, ...plan.rewrites];
  progress?.stage("filter", "start", `Ranking ${filteredPapers.length} papers by relevance + quality`);
  const rerankerConfig = getSettings().reranker;
  const rankSpan = tracer?.startSpan("reranker_scoring", {
    kind: "reranker",
    pid: PID.SEARCH,
    tid: TID_BACKGROUND,
    attrs: { candidateCount: filteredPapers.length, model: rerankerConfig.model },
  });
  let ranked: NormalizedPaper[];
  const topCandidates = maxResults ?? filteredPapers.length;
  try {
    if (filteredPapers.length > 1) {
      ranked = await rankPapers(filteredPapers, queries, signal, progress, (entries) => {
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
      });
    } else {
      ranked = filteredPapers;
    }
    rankSpan?.setAttr("outputCount", ranked.length);
  } catch (err) {
    rankSpan?.setStatus("error");
    throw err;
  } finally {
    rankSpan?.end();
  }

  const result = maxResults != null && ranked.length > maxResults ? ranked.slice(0, maxResults) : ranked;
  progress?.report({
    level: "stage",
    stage: "funnel",
    status: "done",
    message: `Funnel: ${funnelRaw} raw → ${funnelDeduped} deduped → ${funnelFiltered} filtered → ${result.length} ranked`,
    metrics: { raw: funnelRaw, deduped: funnelDeduped, filtered: funnelFiltered, ranked: result.length },
  });

  return result;
}

// ── Paper ranking (relevance + quality) ─────────────────────

/**
 * Relevance gate: papers below this normalized relevance threshold are penalized
 * so that quality alone cannot push irrelevant papers into top-K.
 * Without this, a Q1 high-citation physics paper (quality ≈ 1.0) can outrank
 * a relevant but low-citation PROTAC paper when using linear combination.
 */
const RELEVANCE_GATE = 0.3;
const RELEVANCE_WEIGHT = 0.75;

/** Quartile → normalized score [0, 1] */
const QUARTILE_NORM: Record<string, number> = { Q1: 1.0, Q2: 0.75, Q3: 0.5, Q4: 0.25 };

/**
 * Compute normalized quality score in [0, 1] from bibliometric signals.
 * Quartile (50%) + citation percentile (30%) + IF percentile (20%).
 */
function paperQualityScore(p: NormalizedPaper, maxCitations: number, maxIF: number): number {
  const q = QUARTILE_NORM[p.quality?.sciQuartile ?? ""] ?? 0;
  const citNorm = maxCitations > 0 ? (p.citationCount ?? 0) / maxCitations : 0;
  const ifNorm = maxIF > 0 ? (p.quality?.impactFactor ?? 0) / maxIF : 0;
  const raw = 0.5 * q + 0.3 * citNorm + 0.2 * ifNorm;
  // Preprints (arXiv, bioRxiv, SSRN etc.) have no journal metrics — without a
  // floor they always score 0 and get outranked by any published paper regardless
  // of relevance. A 0.3 floor puts them on par with a Q4 journal, letting the
  // reranker's relevance signal decide the final order.
  if (raw === 0 && p.paperType === "preprint") return 0.3;
  return raw;
}

export interface RankedScoreEntry {
  paper: NormalizedPaper;
  /** Normalized relevance from reranker [0, 1]; null when reranker unavailable */
  relevanceScore: number | null;
  /** paperQualityScore output [0, 1] */
  qualityScore: number;
  /** RELEVANCE_WEIGHT × relevance + (1-w) × gatedQuality (or qualityScore alone if no reranker) */
  finalScore: number;
  /** 1-based rank in the FULL sorted list */
  rankPosition: number;
}

/**
 * Rank papers by combined relevance (reranker) + quality (bibliometric).
 * Falls back to quality-only if reranker fails.
 *
 * Optional `onScored` callback receives the per-paper score breakdown after sort.
 */
export async function rankPapers(
  papers: NormalizedPaper[],
  queries: string[],
  signal?: AbortSignal,
  progress?: ProgressReporter,
  onScored?: (entries: readonly RankedScoreEntry[]) => void,
): Promise<NormalizedPaper[]> {
  const maxCitations = Math.max(1, ...papers.map((p) => p.citationCount ?? 0));
  const maxIF = Math.max(1, ...papers.map((p) => p.quality?.impactFactor ?? 0));

  // Try reranker for relevance scoring
  let relevanceScores: number[] | null = null;
  try {
    const query = queries.join(" | ");
    const documents = papers.map((p) => {
      const parts = [p.title];
      if (p.abstract != null) parts.push(p.abstract);
      return parts.join(". ");
    });
    const rerankStart = Date.now();
    relevanceScores = await getRerankerProvider().rerank(query, documents, signal);
    const rerankMs = Date.now() - rerankStart;
    const sorted = [...relevanceScores].sort((a, b) => b - a);
    const max = sorted[0] ?? 0;
    const min = sorted[sorted.length - 1] ?? 0;
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    progress?.report({
      level: "stage",
      stage: "reranker",
      status: "done",
      message: `Reranker: ${papers.length} papers, ${rerankMs}ms, scores ${min.toFixed(3)}/${median.toFixed(3)}/${max.toFixed(3)}`,
      metrics: { inputCount: papers.length, durationMs: rerankMs, minScore: min, medianScore: median, maxScore: max },
    });
  } catch (err) {
    progress?.report({
      level: "stage",
      stage: "reranker",
      status: "failed",
      message: `Reranker failed, quality-only fallback`,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // Normalize relevance scores to [0, 1]
  const maxRelevance = relevanceScores != null ? Math.max(1e-6, ...relevanceScores) : 0;

  const scored = papers.map((p, i) => {
    const qScore = paperQualityScore(p, maxCitations, maxIF);
    if (relevanceScores != null) {
      const rScore = (relevanceScores[i] ?? 0) / maxRelevance;
      // Relevance gate: below threshold, quality contributes almost nothing.
      // This prevents high-quality but irrelevant papers from ranking above
      // relevant but low-quality papers (relevance is a hard gate, quality is tiebreaker).
      const gatedQuality = rScore >= RELEVANCE_GATE ? qScore : qScore * 0.1;
      return { paper: p, score: RELEVANCE_WEIGHT * rScore + (1 - RELEVANCE_WEIGHT) * gatedQuality, rScore, qScore };
    }
    return { paper: p, score: qScore, rScore: 0, qScore };
  });

  scored.sort((a, b) => b.score - a.score);

  // Log top candidates and tail for debugging ranking decisions
  const topN = Math.min(15, scored.length);
  for (let i = 0; i < topN; i++) {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const s = scored[i]!;
    const rel = relevanceScores?.[papers.indexOf(s.paper)] ?? null;
    log.debug(
      { module: "Search" },
      `rank #${i + 1}: combined=${s.score.toFixed(3)} rel=${s.rScore.toFixed(3)}(raw=${rel?.toFixed(3) ?? "n/a"}) qual=${s.qScore.toFixed(3)} | ${s.paper.title.slice(0, 70)}`,
    );
  }

  if (onScored != null) {
    const entries: RankedScoreEntry[] = scored.map((s, i) => ({
      paper: s.paper,
      relevanceScore: relevanceScores != null ? s.rScore : null,
      qualityScore: s.qScore,
      finalScore: s.score,
      rankPosition: i + 1,
    }));
    onScored(entries);
  }

  return scored.map((s) => s.paper);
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
 * libraries are tags (junction table). Returns the original workId.
 */
export function addPaperToLibrary(sourceWorkId: string, targetLibraryId: string): string {
  if (!/^[\w-]+$/.test(sourceWorkId)) throw new InternalError("Invalid sourceWorkId format");
  getLibrary(targetLibraryId);
  const source = db.select({ id: works.id }).from(works).where(eq(works.id, sourceWorkId)).get();
  if (source == null) throw new NotFoundError(`Source work not found: ${sourceWorkId}`);

  db.insert(libraryWorks).values({ libraryId: targetLibraryId, workId: sourceWorkId }).onConflictDoNothing().run();
  return sourceWorkId;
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
  // Funnel entries were pre-seeded in onBatch callbacks (before dedup). deduplicateByDoi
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
