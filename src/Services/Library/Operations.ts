import {
  streamSearchProviders,
  enrichPapers,
  dedup,
  deduplicateByDoi,
  type NormalizedPaper,
} from "@/Services/Online/SearchDispatch";
import { acquirePapers, type AcquisitionConfig } from "@/Services/Ingestion/AcquisitionPipeline";
import { ingestSingleItem, runEmbedFlusher } from "@/Services/Ingestion/IngestionPipeline";
import { db, getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/Services/Settings";
import { Semaphore } from "@/Lib/Semaphore";
import { BoundedQueue } from "@/Lib/BoundedQueue";
import { type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { QueryPlan } from "@/Types/Query";
import { NotFoundError, InternalError } from "@/Lib/ApiError";
import {
  SEARCH_DEADLINE_MS,
  EMBED_FLUSH_SIZE,
  ACQUISITION_CONCURRENCY,
  ONLINE_DIR,
  sleep,
} from "@/Lib/PipelineConstants";

/**
 * Search academic databases WITHOUT ingesting — returns NormalizedPaper[].
 * Used by DR search_online tool: agent previews candidates, then calls ingest_papers.
 */
export async function searchOnly(
  queries: string[],
  onProgress?: (detail: string) => void,
  signal?: AbortSignal,
): Promise<NormalizedPaper[]> {
  const config = getSettings().onlineSearch;
  const fetchLimit = Math.ceil(config.maxResults * config.overFetchMultiplier);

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

  if (signal?.aborted) return [];

  await enrichPapers(allPapers, config.searchProviders);
  return allPapers;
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
