import {
  streamSearchProviders,
  enrichPapers,
  dedup,
  deduplicateByDoi,
  applyMetadataFiltersWithRelaxation,
  normalizeS2Paper,
  type NormalizedPaper,
} from "@/Services/Online/SearchDispatch";
import { getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem, runEmbedFlusher } from "@/Services/Ingestion/IngestionPipeline";
import { db, getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { QueryPlan, QueryFilters } from "@/Types/Query";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID, TID_BACKGROUND } from "@/Lib/Pipeline/Tracer";
import { embeddingRecordSchema } from "@/Types/Retrieval";
import { NotFoundError, InternalError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import { getReadTableName, getWriteTableName } from "@/Lib/EmbeddingTableRouter";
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
  /** Enable S2 recommendation expansion (seeds from top-cited results). Default: false */
  s2Recommendations?: boolean;
  tracer?: Tracer;
}

/**
 * Search academic databases — returns NormalizedPaper[] ranked by relevance + quality.
 *
 * Shared by both DR search_online and the main online pipeline.
 * Optional features: S2 recommendations, metadata filters, progress reporting.
 */
export async function searchOnly(plan: QueryPlan, opts: SearchOptions = {}): Promise<NormalizedPaper[]> {
  const { progress, signal, maxResults, filters, s2Recommendations, tracer } = opts;
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  if (signal?.aborted === true) return [];
  progress?.stage("search", "start", "Searching academic databases");

  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);
  const pushPromises: Promise<boolean>[] = [];

  const filteredProviders = filterProvidersByDomain(config.searchProviders, plan.domain);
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
        attrs: { resultCount: papers.length },
      });
      const novel = dedup(papers, seenDoi, seenTitle);
      progress?.provider(providerName, "done", `+${novel.length} papers`);
      for (const p of novel) pushPromises.push(paperQueue.push(p));
    },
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
  if (s2Recommendations === true) {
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
        attrs: { seedCount: s2Seeds.length },
      });
      try {
        const s2Config = config.searchProviders.find((p) => p.provider === "semantic_scholar");
        const s2Key = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;
        const recs = await getS2Recommendations(s2Seeds, [], 20, s2Key);
        const novel = dedup(recs.map(normalizeS2Paper), seenDoi, seenTitle);
        allPapers.push(...novel);
        s2Span?.setAttr("resultCount", novel.length);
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
  const enrichSpan = tracer?.startSpan("enrich", {
    kind: "tool",
    pid: PID.SEARCH,
    tid: TID_BACKGROUND,
    attrs: { paperCount: dedupedPapers.length },
  });
  try {
    await enrichPapers(dedupedPapers, config.searchProviders);
  } catch (err) {
    enrichSpan?.setStatus("error");
    throw err;
  } finally {
    enrichSpan?.end();
  }
  progress?.stage("search", "progress", `Found ${dedupedPapers.length} papers`);

  // Metadata filters (user-specified year, journal, etc.)
  const filteredPapers =
    filters != null
      ? applyMetadataFiltersWithRelaxation(dedupedPapers, filters, (msg) => progress?.stage("search", "progress", msg))
      : dedupedPapers;
  const funnelFiltered = filteredPapers.length;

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
  try {
    ranked = filteredPapers.length > 1 ? await rankPapers(filteredPapers, queries, signal, progress) : filteredPapers;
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
  return 0.5 * q + 0.3 * citNorm + 0.2 * ifNorm;
}

/**
 * Rank papers by combined relevance (reranker) + quality (bibliometric).
 * Falls back to quality-only if reranker fails.
 */
export async function rankPapers(
  papers: NormalizedPaper[],
  queries: string[],
  signal?: AbortSignal,
  progress?: ProgressReporter,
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
): Promise<{ ingested: string[]; embedFailed?: boolean }> {
  const settings = getSettings();
  const config = settings.onlineSearch;
  const embedBatchSize = settings.embedding.batchSize ?? 64;
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(embedBatchSize * 3);
  const embedDone = runEmbedFlusher(embedQueue, embedBatchSize);
  const ingested: string[] = [];
  const paperTidMap = new Map<string, number>();

  const acqConfig: AcquisitionConfig = {
    fullText: config.fullText,
    fullTextProviders: config.fullTextProviders,
    pdfSourceProviders: config.pdfSourceProviders,
    downloadProviders: config.downloadProviders,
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
  try {
    const embedStats = await embedDone;
    onProgress?.(`Embedding done: ${embedStats.totalEmbeddings} vectors in ${embedStats.batches} batches`);
  } catch (err) {
    embedFailed = true;
    onProgress?.(`Embedding failed: ${(err as Error).message}`);
  }

  return { ingested, embedFailed };
}

/**
 * Copy a paper from one library to another using content-addressed storage.
 * OCR cache hit → ~3s (skips OCR entirely). Returns the new workId.
 */
export async function copyPaperToLibrary(sourceWorkId: string, targetLibraryId: string): Promise<string> {
  if (!/^[\w-]+$/.test(sourceWorkId)) throw new InternalError("Invalid sourceWorkId format");
  const source = db.select().from(works).where(eq(works.id, sourceWorkId)).get();
  if (source == null) throw new NotFoundError(`Source work not found: ${sourceWorkId}`);
  if (source.contentHash == null) throw new InternalError(`Source work has no contentHash: ${sourceWorkId}`);

  const newWorkId = `dr-copy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // ① Copy SQLite rows (works + evidenceObjects + retrievalViews)
  const srcObjects = db.select().from(evidenceObjects).where(eq(evidenceObjects.workId, sourceWorkId)).all();
  const srcViews = db.select().from(retrievalViews).where(eq(retrievalViews.workId, sourceWorkId)).all();

  // Build ID remapping: old objectId → new objectId
  const objectIdMap = new Map<string, string>();
  for (const obj of srcObjects) {
    objectIdMap.set(obj.id, `${newWorkId}-obj-${obj.id.slice(-8)}`);
  }

  db.transaction((tx) => {
    // Insert new work row
    tx.insert(works)
      .values({
        ...source,
        id: newWorkId,
        libraryId: targetLibraryId,
        embeddingStatus: "pending",
      })
      .run();

    // Batch insert evidence objects with new IDs (7 cols × 100 = 700 < 999)
    if (srcObjects.length > 0) {
      const objValues = srcObjects.map((obj) => ({
        ...obj,
        id: objectIdMap.get(obj.id) ?? obj.id,
        workId: newWorkId,
      }));
      const OBJ_BATCH = 100;
      for (let i = 0; i < objValues.length; i += OBJ_BATCH) {
        tx.insert(evidenceObjects)
          .values(objValues.slice(i, i + OBJ_BATCH))
          .run();
      }
    }

    // Batch insert retrieval views with remapped objectIds (8 cols × 100 = 800 < 999)
    if (srcViews.length > 0) {
      const viewValues = srcViews.map((view) => ({
        ...view,
        id: `${newWorkId}-view-${view.id.slice(-8)}`,
        workId: newWorkId,
        objectId: objectIdMap.get(view.objectId) ?? view.objectId,
      }));
      const VIEW_BATCH = 100;
      for (let i = 0; i < viewValues.length; i += VIEW_BATCH) {
        tx.insert(retrievalViews)
          .values(viewValues.slice(i, i + VIEW_BATCH))
          .run();
      }
    }
  });

  // ② Copy LanceDB vectors (query source vectors, re-add with new workId + libraryId)
  // During reindex, source vectors may be in the shadow (write) table if the paper was ingested mid-reindex.
  // Try read table first, fall back to write table.
  try {
    const lanceDb = await getLanceDb();
    const readTable = getReadTableName();
    const writeTable = getWriteTableName();
    const tableNames = await lanceDb.tableNames();
    const whereClause = `workId = '${sourceWorkId.replace(/'/g, "''")}'`;
    let srcVectors: Record<string, unknown>[] = [];
    if (tableNames.includes(readTable)) {
      const table = await lanceDb.openTable(readTable);
      srcVectors = await table.query().where(whereClause).limit(10000).toArray();
    }
    if (srcVectors.length === 0 && writeTable !== readTable && tableNames.includes(writeTable)) {
      const shadowTable = await lanceDb.openTable(writeTable);
      srcVectors = await shadowTable.query().where(whereClause).limit(10000).toArray();
    }

    if (srcVectors.length > 0) {
      // Build view ID remap: old LanceDB id (= old viewId) → new view ID in SQLite
      const viewIdMap = new Map<string, string>();
      for (const view of srcViews) {
        viewIdMap.set(view.id, `${newWorkId}-view-${view.id.slice(-8)}`);
      }

      // Explicitly pick fields — Arrow FixedSizeList (vector) carries internal metadata that breaks re-insert
      const newVectors = srcVectors.map((row) => {
        // LanceDB returns Arrow FixedSizeList for vector — convert to plain array before Zod parse
        const rawRow = row as Record<string, unknown>;
        const vec = rawRow.vector;
        const plainVector = Array.isArray(vec) ? vec : Array.from(vec as Iterable<number>);
        const parsed = embeddingRecordSchema.parse({ ...rawRow, vector: plainVector });
        return {
          id: viewIdMap.get(parsed.id) ?? `${newWorkId}-v-${parsed.id.slice(-8)}`,
          vector: parsed.vector,
          objectId: objectIdMap.get(parsed.objectId) ?? parsed.objectId,
          workId: newWorkId,
          libraryId: targetLibraryId,
          viewType: parsed.viewType,
          objectType: parsed.objectType,
          pageNum: parsed.pageNum,
          caption: parsed.caption,
          sourceMode: parsed.sourceMode,
        };
      });
      const destTbl = await lanceDb.openTable(writeTable);
      await destTbl.add(newVectors);
    }
    // Mark as ready after successful vector copy
    db.update(works).set({ embeddingStatus: "ready" }).where(eq(works.id, newWorkId)).run();
  } catch (err) {
    log.warn(
      { module: "Library" },
      `LanceDB copy failed for ${sourceWorkId}, rolling back SQLite: ${(err as Error).message}`,
    );
    // Roll back SQLite rows — work stuck in "pending" with no vectors is unrecoverable
    db.transaction((tx) => {
      tx.delete(retrievalViews).where(eq(retrievalViews.workId, newWorkId)).run();
      tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, newWorkId)).run();
      tx.delete(works).where(eq(works.id, newWorkId)).run();
    });
    throw new InternalError(`LanceDB copy failed for ${sourceWorkId}: ${(err as Error).message}`);
  }

  return newWorkId;
}
