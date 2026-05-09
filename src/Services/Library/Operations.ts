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
import { getS2Recommendations, batchLookupS2 } from "@/Providers/Search/SemanticScholar";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem, runEmbedFlusher } from "@/Services/Ingestion/IngestionPipeline";
import { cleanupLanceDbForWorks, cleanupFailedWork } from "@/Services/Ingestion/Ingestion";
import { getWorkEmbeddingStatus } from "@/Services/Ingestion/IngestionRepository";
import { db } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { eq, or, inArray } from "drizzle-orm";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { QueryPlan, QueryFilters } from "@/Types/Query";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID, TID_BACKGROUND } from "@/Lib/Pipeline/Tracer";
import { funnelKey, type PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";
import { listLibraryPapers } from "@/Services/Library/PaperRepository";
import { NotFoundError, InternalError } from "@/Lib/ApiError";
import { getLibrary } from "@/Services/Library/Management";
import { log } from "@/Lib/Logger";
import { filterProvidersByDomain } from "@/Lib/DomainProviderMatrix";
import { SEARCH_DEADLINE_MS, ACQUISITION_CONCURRENCY, ONLINE_DIR, sleep } from "@/Lib/Pipeline/PipelineConstants";
import { getRerankerProvider } from "@/Services/ProviderInstances";

export interface SearchOptions {
  /** Progress reporter for logging + SSE */
  progress?: ProgressReporter;
  signal?: AbortSignal;
  /** Truncate results to top N after ranking */
  maxResults?: number;
  /** User-specified metadata filters (year, journal, etc.) */
  filters?: QueryFilters;
  tracer?: Tracer;
  funnel?: PaperFunnel;
}

/**
 * Search academic databases — returns NormalizedPaper[] ranked by relevance + quality.
 *
 * Shared by both DR search_online and the main online pipeline.
 * Optional features: S2 recommendations, metadata filters, progress reporting.
 */
export async function searchOnly(plan: QueryPlan, opts: SearchOptions = {}): Promise<NormalizedPaper[]> {
  const { progress, signal, maxResults, filters, tracer, funnel } = opts;
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  if (signal?.aborted === true) return [];
  progress?.stage("search", "start", "Searching academic databases");

  const filteredProviders = filterProvidersByDomain(config.searchProviders, plan.domain);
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
    (papers, providerName, wallStartMs, durationMs) => {
      const tid = tracer?.allocateTid(PID.SEARCH, providerName) ?? 0;
      tracer?.addCompletedSpan(`search:${providerName}`, wallStartMs, durationMs, {
        kind: "retriever",
        pid: PID.SEARCH,
        tid,
        attrs: {
          resultCount: papers.length,
          ...summarizeProviderBatch(papers, fetchLimit),
        },
      });
      // Seed funnel BEFORE dedup — captures pre-merge state for later analysis.
      // dedup mutates kept papers in place to merge sources arrays.
      funnel?.upsertBatch(papers);
      const novel = dedup(papers, seenDoi, seenTitle);
      progress?.provider(providerName, "done", `+${novel.length} papers`);
      for (const p of novel) pushPromises.push(paperQueue.push(p));
    },
    undefined,
    signal,
  );

  await Promise.race([searchStream.done, sleep(SEARCH_DEADLINE_MS)]);
  if (searchStream.resolved < searchStream.total) {
    tracer?.event("search_deadline", {
      pid: PID.SEARCH,
      attrs: {
        resolvedProviders: searchStream.resolved,
        totalProviders: searchStream.total,
        deadlineMs: SEARCH_DEADLINE_MS,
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
        if (novel.length > 0) progress?.provider("s2_recommendations", "done", `+${novel.length} papers`);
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
    await enrichPapers(papersToEnrich, config.searchProviders);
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
      ? applyMetadataFiltersWithRelaxation(dedupedPapers, filters, (msg) => progress?.stage("search", "progress", msg))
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
  onProgress?: (detail: string) => void,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<{ ingested: string[]; embedFailed?: boolean; embedError?: string }> {
  const settings = getSettings();
  const config = settings.onlineSearch;
  const embedBatchSize = settings.embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(embedBatchSize * 3);
  const embedDone = runEmbedFlusher(embedQueue, embedBatchSize);
  let ingested: string[] = [];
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
    onlineDir: ONLINE_DIR,
    tracer,
    paperTidMap,
  };

  await acquirePapers(
    papers,
    libraryId,
    acqConfig,
    async (item) => {
      const result = await ingestSingleItem(item, { ocrSem, embedQueue, libraryId, signal, tracer, paperTidMap });
      if (result.status === "ingested") {
        ingested.push(result.workId);
        onProgress?.(`Ingested ${ingested.length}/${papers.length}`);
      }
    },
    undefined,
    signal,
  );

  embedQueue.close();
  let embedFailed = false;
  let embedError: string | undefined;
  try {
    const embedStats = await embedDone;
    onProgress?.(`Embedding done: ${embedStats.totalEmbeddings} vectors in ${embedStats.batches} batches`);
  } catch (err) {
    embedFailed = true;
    embedError = (err as Error).message;
    onProgress?.(`Embedding failed: ${embedError}`);
    const failedIds = ingested.filter((id) => getWorkEmbeddingStatus(id) !== "ready");
    if (failedIds.length > 0) {
      await cleanupLanceDbForWorks(failedIds);
      for (const id of failedIds) cleanupFailedWork(id);
    }
    ingested = ingested.filter((id) => !failedIds.includes(id));
  }

  return { ingested, embedFailed, embedError };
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

// ── Resolve + Ingest (stateless, for MCP / external API) ──────

export interface PaperIdentifier {
  doi?: string;
  s2Id?: string;
  pmid?: string;
}

export interface ResolveAndIngestResult {
  ingested: Array<{ paperId: string; title: string; fullText: boolean }>;
  alreadyExisted: string[];
  notFound: string[];
  failed: string[];
}

/**
 * Resolve paper identifiers (DOI/S2ID/PMID) → NormalizedPaper → ingest.
 * Papers already in the works table are skipped (just tagged to library).
 */
export async function resolveAndIngest(
  identifiers: PaperIdentifier[],
  libraryId: string,
  signal?: AbortSignal,
): Promise<ResolveAndIngestResult> {
  const alreadyExisted: string[] = [];
  const notFound: string[] = [];

  // Collect all identifiers for batch lookup
  const dois = identifiers.map((id) => id.doi).filter((d): d is string => d != null);
  const s2Ids = identifiers.map((id) => id.s2Id).filter((s): s is string => s != null);
  const pmids = identifiers.map((id) => id.pmid).filter((p): p is string => p != null);

  // Check works table for existing papers
  const existingMap = new Map<string, string>(); // identifier → workId
  if (dois.length > 0 || s2Ids.length > 0 || pmids.length > 0) {
    const conditions = [];
    if (dois.length > 0) conditions.push(inArray(works.doi, dois));
    if (s2Ids.length > 0) conditions.push(inArray(works.s2Id, s2Ids));
    if (pmids.length > 0) conditions.push(inArray(works.pmid, pmids));
    const existing = db
      .select({ id: works.id, doi: works.doi, s2Id: works.s2Id, pmid: works.pmid })
      .from(works)
      .where(or(...conditions))
      .all();
    for (const row of existing) {
      if (row.doi != null) existingMap.set(row.doi, row.id);
      if (row.s2Id != null) existingMap.set(row.s2Id, row.id);
      if (row.pmid != null) existingMap.set(row.pmid, row.id);
    }
  }

  // Separate: already-ingested vs need-resolution
  const toResolve: PaperIdentifier[] = [];
  for (const id of identifiers) {
    const existingId =
      (id.doi != null ? existingMap.get(id.doi) : undefined) ??
      (id.s2Id != null ? existingMap.get(id.s2Id) : undefined) ??
      (id.pmid != null ? existingMap.get(id.pmid) : undefined);
    if (existingId != null) {
      addPaperToLibrary(existingId, libraryId);
      alreadyExisted.push(existingId);
    } else {
      toResolve.push(id);
    }
  }

  if (toResolve.length === 0) {
    return { ingested: [], alreadyExisted, notFound, failed: [] };
  }

  // Format as S2 batch API IDs
  const s2QueryIds = toResolve
    .map((id) => {
      if (id.s2Id != null) return id.s2Id;
      if (id.doi != null) return `DOI:${id.doi.replace(/^https?:\/\/doi\.org\//i, "")}`;
      if (id.pmid != null) return `PMID:${id.pmid}`;
      return null;
    })
    .filter((s): s is string => s != null);

  // Resolve via S2 batch API (returns only found papers, nulls filtered)
  const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;
  const s2Papers = await batchLookupS2(s2QueryIds, undefined, apiKey);

  // Build lookup by DOI and S2 paperId for matching back to query IDs
  const resolvedByDoi = new Map<string, NormalizedPaper>();
  const resolvedByS2Id = new Map<string, NormalizedPaper>();
  for (const raw of s2Papers) {
    const norm = normalizeS2Paper(raw);
    if (norm.doi != null) resolvedByDoi.set(norm.doi.toLowerCase(), norm);
    if (norm.s2Id != null) resolvedByS2Id.set(norm.s2Id, norm);
  }

  // Match resolved papers back to query IDs; track not-found
  const papersToIngestMap = new Map<string, NormalizedPaper>();
  for (const queryId of s2QueryIds) {
    const doiMatch = queryId.startsWith("DOI:") ? resolvedByDoi.get(queryId.slice(4).toLowerCase()) : undefined;
    const s2Match = resolvedByS2Id.get(queryId);
    const pmidMatch = queryId.startsWith("PMID:")
      ? s2Papers.find((p) => p.externalIds?.PubMed === queryId.slice(5))
      : undefined;
    const matched = doiMatch ?? s2Match ?? (pmidMatch != null ? normalizeS2Paper(pmidMatch) : undefined);
    if (matched != null) {
      papersToIngestMap.set(queryId, matched);
    } else {
      notFound.push(queryId);
    }
  }

  const papersToIngest = [...papersToIngestMap.values()];
  if (papersToIngest.length === 0) {
    return { ingested: [], alreadyExisted, notFound, failed: [] };
  }

  const result = await ingestPapers(papersToIngest, libraryId, undefined, signal);
  if (result.embedFailed === true) {
    log.warn({ module: "Library" }, `resolveAndIngest embed failed: ${result.embedError}`);
  }

  const ingestedSet = new Set(result.ingested);
  const ingestedPapers = listLibraryPapers(libraryId).filter((p) => ingestedSet.has(p.paperId));

  const ingestedCount = ingestedPapers.length;
  const expectedCount = papersToIngest.length;
  const failedCount = expectedCount - ingestedCount;
  const failed =
    failedCount > 0
      ? papersToIngest
          .filter(
            (p) =>
              !ingestedPapers.some(
                (ip) => (p.doi != null && ip.doi === p.doi) || (p.s2Id != null && ip.paperId === p.s2Id),
              ),
          )
          .map((p) => p.doi ?? p.s2Id ?? "unknown")
      : [];

  return {
    ingested: ingestedPapers.map((p) => ({
      paperId: p.paperId,
      title: p.title,
      fullText: p.fullTextAvailable,
    })),
    alreadyExisted,
    notFound,
    failed,
  };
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
    if ((p.sources?.length ?? 0) === 1) {
      const only = p.sources![0]!;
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
  const yearBuckets: Record<string, number> = {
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
    if (y == null) yearBuckets["unknown"]!++;
    else if (y > 2024) yearBuckets[">2024"]!++;
    else if (y >= 2020) yearBuckets["2020-2024"]!++;
    else if (y >= 2015) yearBuckets["2015-2019"]!++;
    else if (y >= 2010) yearBuckets["2010-2014"]!++;
    else yearBuckets["<2010"]!++;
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
