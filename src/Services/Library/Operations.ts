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
import type { ProgressReporter } from "@/Lib/ProgressReporter";
import { NotFoundError, InternalError } from "@/Lib/ApiError";
import {
  SEARCH_DEADLINE_MS,
  EMBED_FLUSH_SIZE,
  ACQUISITION_CONCURRENCY,
  ONLINE_DIR,
  sleep,
} from "@/Lib/PipelineConstants";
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
}

/**
 * Search academic databases — returns NormalizedPaper[] ranked by relevance + quality.
 *
 * Shared by both DR search_online and the main online pipeline.
 * Optional features: S2 recommendations, metadata filters, progress reporting.
 */
export async function searchOnly(plan: QueryPlan, opts: SearchOptions = {}): Promise<NormalizedPaper[]> {
  const { progress, signal, maxResults, filters, s2Recommendations } = opts;
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  if (signal?.aborted) return [];
  progress?.stage("search", "start", "Searching academic databases");

  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);
  const pushPromises: Promise<boolean>[] = [];

  const searchStream = streamSearchProviders(config.searchProviders, plan, fetchLimit, (papers, providerName) => {
    const novel = dedup(papers, seenDoi, seenTitle);
    progress?.provider(providerName, "done", `+${novel.length} papers`);
    for (const p of novel) pushPromises.push(paperQueue.push(p));
  });

  await Promise.race([searchStream.done, sleep(SEARCH_DEADLINE_MS)]);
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
    if (s2Seeds.length > 0) {
      try {
        const s2Config = config.searchProviders.find((p) => p.provider === "semantic_scholar");
        const s2Key = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;
        const recs = await getS2Recommendations(s2Seeds, [], 20, s2Key);
        const novel = dedup(recs.map(normalizeS2Paper), seenDoi, seenTitle);
        allPapers.push(...novel);
        if (novel.length > 0) progress?.provider("s2_recommendations", "done", `+${novel.length} papers`);
      } catch (err) {
        console.warn(`[searchOnly] S2 recommendations failed: ${err}`);
      }
    }
  }

  if (signal?.aborted) return [];

  const dedupedPapers = deduplicateByDoi(allPapers);
  await enrichPapers(dedupedPapers, config.searchProviders);
  progress?.stage("search", "progress", `Found ${dedupedPapers.length} papers`);

  // Metadata filters (user-specified year, journal, etc.)
  const filteredPapers =
    filters != null
      ? applyMetadataFiltersWithRelaxation(dedupedPapers, filters, (msg) => progress?.stage("search", "progress", msg))
      : dedupedPapers;

  if (filteredPapers.length === 0) return [];

  // Rank by relevance + quality
  const queries = [plan.cleanedQuestion, ...plan.rewrites];
  progress?.stage("filter", "start", `Ranking ${filteredPapers.length} papers by relevance + quality`);
  const ranked = filteredPapers.length > 1 ? await rankPapers(filteredPapers, queries, signal) : filteredPapers;

  const result = maxResults != null && ranked.length > maxResults ? ranked.slice(0, maxResults) : ranked;
  progress?.stage("filter", "done", `${result.length} papers selected`);

  return result;
}

// ── Paper ranking (relevance + quality) ─────────────────────

/** Weight for relevance vs quality in combined score (0 = pure quality, 1 = pure relevance) */
const RELEVANCE_WEIGHT = 0.6;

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
    relevanceScores = await getRerankerProvider().rerank(query, documents, signal);
  } catch (err) {
    console.warn(
      `[searchOnly] Reranker failed, falling back to quality-only: ${err instanceof Error ? err.message : err}`,
    );
  }

  // Normalize relevance scores to [0, 1]
  const maxRelevance = relevanceScores != null ? Math.max(1e-6, ...relevanceScores) : 0;

  const scored = papers.map((p, i) => {
    const qScore = paperQualityScore(p, maxCitations, maxIF);
    if (relevanceScores != null) {
      const rScore = (relevanceScores[i] ?? 0) / maxRelevance;
      return { paper: p, score: RELEVANCE_WEIGHT * rScore + (1 - RELEVANCE_WEIGHT) * qScore };
    }
    return { paper: p, score: qScore };
  });

  scored.sort((a, b) => b.score - a.score);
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
): Promise<{ ingested: string[]; embedFailed?: boolean }> {
  const config = getSettings().onlineSearch;
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(EMBED_FLUSH_SIZE * 3);
  const embedDone = runEmbedFlusher(embedQueue);
  const ingested: string[] = [];

  const acqConfig: AcquisitionConfig = {
    fullText: config.fullText,
    fullTextProviders: config.fullTextProviders,
    pdfSourceProviders: config.pdfSourceProviders,
    downloadProviders: config.downloadProviders,
    fulltextConcurrency: config.initialConcurrency,
    downloadConcurrency: config.initialConcurrency,
    pMapConcurrency: ACQUISITION_CONCURRENCY,
    onlineDir: ONLINE_DIR,
  };

  await acquirePapers(
    papers,
    libraryId,
    acqConfig,
    async (item) => {
      const result = await ingestSingleItem(item, { ocrSem, embedQueue, libraryId, signal });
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
    await embedDone;
  } catch (err) {
    embedFailed = true;
    console.error(`[Pipeline] Embed flusher failed: ${(err as Error).message}`);
  }

  return { ingested, embedFailed };
}

/**
 * Search academic databases and ingest results into a specific library.
 * Simplified version of `onlineSearch` for DR agent tools:
 * - Takes raw query strings (not QueryPlan)
 * - Skips LLM filter (agent already decided what to search)
 * - Reports progress via callback instead of SSE
 */
export async function searchAndIngestPapers(
  queries: string[],
  libraryId: string,
  onProgress?: (detail: string) => void,
  signal?: AbortSignal,
): Promise<{ ingested: string[]; paperCount: number; embedFailed?: boolean }> {
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

  // ① Search
  onProgress?.("Searching academic databases");
  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const paperQueue = new BoundedQueue<NormalizedPaper>(200);
  const pushPromises: Promise<boolean>[] = [];

  const plan: QueryPlan = {
    originalQuestion: queries[0] ?? "",
    cleanedQuestion: queries[0] ?? "",
    rewrites: queries,
    keyphrases: queries,
    keywords: [],
    queryIntent: "survey",
  };

  const searchStream = streamSearchProviders(config.searchProviders, plan, fetchLimit, (papers) => {
    const novel = dedup(papers, seenDoi, seenTitle);
    for (const p of novel) pushPromises.push(paperQueue.push(p));
  });

  await Promise.race([searchStream.done, sleep(SEARCH_DEADLINE_MS)]);
  paperQueue.close();
  await Promise.allSettled(pushPromises);

  const allPapers = deduplicateByDoi(paperQueue.drain(paperQueue.length));
  onProgress?.(`Found ${allPapers.length} papers`);

  if (signal?.aborted) return { ingested: [], paperCount: allPapers.length };

  // Enrich: S2 batch (abstract/s2Id/pdfUrl) + journal quality
  await enrichPapers(allPapers, config.searchProviders);

  // ② Streaming acquire → ingest
  const ocrSem = new Semaphore(config.initialConcurrency);
  const embedQueue = new BoundedQueue<PendingEmbedding>(EMBED_FLUSH_SIZE * 3);
  const embedDone = runEmbedFlusher(embedQueue);
  const ingested: string[] = [];

  const acqConfig: AcquisitionConfig = {
    fullText: config.fullText,
    fullTextProviders: config.fullTextProviders,
    pdfSourceProviders: config.pdfSourceProviders,
    downloadProviders: config.downloadProviders,
    fulltextConcurrency: config.initialConcurrency,
    downloadConcurrency: config.initialConcurrency,
    pMapConcurrency: ACQUISITION_CONCURRENCY,
    onlineDir: ONLINE_DIR,
  };

  await acquirePapers(
    allPapers,
    libraryId,
    acqConfig,
    async (item) => {
      const result = await ingestSingleItem(item, { ocrSem, embedQueue, libraryId, signal });
      if (result.status === "ingested") {
        ingested.push(result.workId);
        onProgress?.(`Ingested ${ingested.length}/${allPapers.length}`);
      }
    },
    undefined,
    signal,
  );

  embedQueue.close();
  let embedFailed = false;
  try {
    await embedDone;
  } catch (err) {
    embedFailed = true;
    console.error(`[Pipeline] Embed flusher failed: ${(err as Error).message}`);
  }

  return { ingested, paperCount: allPapers.length, embedFailed };
}

/**
 * Copy a paper from one library to another using content-addressed storage.
 * OCR cache hit → ~3s (skips OCR entirely). Returns the new workId.
 */
export async function copyPaperToLibrary(sourceWorkId: string, targetLibraryId: string): Promise<string> {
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

    // Insert evidence objects with new IDs
    for (const obj of srcObjects) {
      const newObjId = objectIdMap.get(obj.id)!;
      tx.insert(evidenceObjects)
        .values({ ...obj, id: newObjId, workId: newWorkId })
        .run();
    }

    // Insert retrieval views with remapped objectIds
    for (const view of srcViews) {
      const newObjId = objectIdMap.get(view.objectId) ?? view.objectId;
      tx.insert(retrievalViews)
        .values({
          ...view,
          id: `${newWorkId}-view-${view.id.slice(-8)}`,
          workId: newWorkId,
          objectId: newObjId,
        })
        .run();
    }
  });

  // ② Copy LanceDB vectors (query source vectors, re-add with new workId + libraryId)
  try {
    const lanceDb = await getLanceDb();
    const tableNames = await lanceDb.tableNames();
    if (tableNames.includes("embeddings")) {
      const table = await lanceDb.openTable("embeddings");
      // Use query() (no vector search) to fetch all rows for this workId
      const srcVectors = await table
        .query()
        .where(`workId = '${sourceWorkId.replace(/'/g, "''")}'`)
        .limit(10000)
        .toArray();

      if (srcVectors.length > 0) {
        // Build view ID remap: old LanceDB id (= old viewId) → new view ID in SQLite
        const viewIdMap = new Map<string, string>();
        for (const view of srcViews) {
          viewIdMap.set(view.id, `${newWorkId}-view-${view.id.slice(-8)}`);
        }

        // Explicitly pick fields — Arrow FixedSizeList (vector) carries internal metadata that breaks re-insert
        const newVectors = srcVectors.map((row) => ({
          id: viewIdMap.get(row.id as string) ?? `${newWorkId}-v-${(row.id as string).slice(-8)}`,
          vector: Array.from(row.vector as Iterable<number>),
          objectId: objectIdMap.get(row.objectId as string) ?? (row.objectId as string),
          workId: newWorkId,
          libraryId: targetLibraryId,
          viewType: row.viewType,
          objectType: row.objectType,
          pageNum: row.pageNum,
          caption: row.caption,
          sourceMode: row.sourceMode,
        }));
        await table.add(newVectors);
      }
    }
    // Mark as ready after successful vector copy
    db.update(works).set({ embeddingStatus: "ready" }).where(eq(works.id, newWorkId)).run();
  } catch (err) {
    console.warn(
      `[ContentStore] LanceDB copy failed for ${sourceWorkId}, rolling back SQLite: ${(err as Error).message}`,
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
