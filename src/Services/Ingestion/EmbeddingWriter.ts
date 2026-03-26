import { db } from "@/DB/Client";
import { getLanceDb } from "@/DB/Client";
import { works, retrievalViews } from "@/DB/Schema";
import { getEmbeddingProvider } from "@/Services/ProviderInstances";
import { getSettings } from "@/Services/Settings";
import { withRetry } from "@/Lib/Retry";
import { InternalError } from "@/Lib/ApiError";
import type { EmbeddingRecord, PendingEmbedding } from "@/Types/Retrieval";
import { inArray } from "drizzle-orm";
import { Semaphore } from "@/Lib/Semaphore";

const EMBED_BATCH_SIZE = 64;

/**
 * Per-library LanceDB write lock. LanceDB add() is not transactional —
 * concurrent writes to the same table can corrupt the index.
 * Different libraries can write in parallel (separate lock per libraryId).
 */
const lanceWriteLocks = new Map<string, Semaphore>();

function getLanceWriteLock(libraryId: string): Semaphore {
  let lock = lanceWriteLocks.get(libraryId);
  if (lock == null) {
    lock = new Semaphore(1);
    lanceWriteLocks.set(libraryId, lock);
  }
  return lock;
}

/**
 * Embed a batch of candidates and write to LanceDB.
 * Handles candidates from multiple papers (mixed workIds).
 */
export async function batchEmbedChunk(embeddings: PendingEmbedding[]): Promise<void> {
  const provider = getEmbeddingProvider();
  const maxChars = getSettings().embedding.maxInputChars;

  // Separate visual embeddings from text embeddings
  const textEmbeddings = embeddings.filter((e) => e.viewType !== "visual_embedding");
  const visualEmbeddings = embeddings.filter((e) => e.viewType === "visual_embedding");

  const expanded: { emb: PendingEmbedding; text: string }[] = [];
  for (const emb of textEmbeddings) {
    if (emb.text.trim().length === 0) continue;
    for (const text of chunkText(emb.text, maxChars)) {
      // Strip all whitespace and pipe separators — vLLM rejects strings with no real content
      if (text.trim().length === 0 || text.replace(/[|\s\-]/g, "").length === 0) continue;
      expanded.push({ emb, text });
    }
  }

  const allRecords: EmbeddingRecord[] = [];

  // Text embeddings (batched)
  for (let i = 0; i < expanded.length; i += EMBED_BATCH_SIZE) {
    const slice = expanded.slice(i, i + EMBED_BATCH_SIZE);
    const vectors = await provider.embedBatch(
      slice.map((e) => e.text),
      "document",
    );

    if (vectors.length !== slice.length) {
      throw new InternalError(`Embedding count mismatch: expected ${slice.length}, got ${vectors.length}`);
    }

    for (let j = 0; j < slice.length; j++) {
      const item = slice[j];
      const vector = vectors[j];
      if (item === undefined || vector === undefined) {
        throw new InternalError(`Embedding batch mismatch at index ${j}`);
      }
      allRecords.push({
        id: item.emb.viewId,
        vector,
        objectId: item.emb.objectId,
        workId: item.emb.workId,
        libraryId: item.emb.libraryId,
        viewType: item.emb.viewType,
        objectType: item.emb.objectType,
        pageNum: item.emb.pageNum,
        caption: item.emb.caption,
        sourceMode: item.emb.sourceMode,
      });
    }
  }

  // Visual embeddings (one at a time — each needs image loading).
  // Best-effort: failures are silently skipped. Text embeddings are sufficient for retrieval;
  // visual embedding is additive. This also handles non-VL models gracefully.
  if (visualEmbeddings.length > 0) {
    for (const emb of visualEmbeddings) {
      try {
        const meta = emb.metadata != null ? (JSON.parse(emb.metadata) as { imagePath?: string }) : null;
        const imagePath = meta?.imagePath;
        if (imagePath == null) continue;

        let vector: number[];
        if (provider.supportsVisual && provider.embedVisual != null) {
          vector = await provider.embedVisual(emb.text, imagePath);
        } else {
          const vecs = await provider.embedBatch([emb.text], "document");
          const v = vecs[0];
          if (v == null) continue;
          vector = v;
        }
        allRecords.push({
          id: emb.viewId,
          vector,
          objectId: emb.objectId,
          workId: emb.workId,
          libraryId: emb.libraryId,
          viewType: emb.viewType,
          objectType: emb.objectType,
          pageNum: emb.pageNum,
          caption: emb.caption,
          sourceMode: emb.sourceMode,
        });
      } catch (err) {
        console.warn(`[Embed] Visual embedding failed for ${emb.viewId}: ${(err as Error).message}`);
        /* visual embedding is best-effort — skip entirely */
      }
    }
  }

  // Guard: filter out records whose works were deleted (e.g. library deleted mid-pipeline).
  // Check SQLite — if the work row is gone, skip LanceDB write for those records.
  const liveWorkIds = new Set(
    db
      .select({ id: works.id })
      .from(works)
      .where(inArray(works.id, [...new Set(allRecords.map((r) => r.workId))]))
      .all()
      .map((r) => r.id),
  );
  const liveRecords = allRecords.filter((r) => liveWorkIds.has(r.workId));
  if (liveRecords.length === 0) return;
  if (liveRecords.length < allRecords.length) {
    console.warn(`[Embed] Skipped ${allRecords.length - liveRecords.length} records for deleted works`);
  }

  // Per-library LanceDB write lock — prevents concurrent index corruption
  const libraryIds = [...new Set(liveRecords.map((r) => r.libraryId))];
  const locks = libraryIds.map((lid) => getLanceWriteLock(lid));
  for (const lock of locks) await lock.acquire();

  try {
    await withRetry(
      async () => {
        const lanceDb = await getLanceDb();
        const tableNames = await lanceDb.tableNames();
        if (tableNames.includes("embeddings")) {
          const table = await lanceDb.openTable("embeddings");
          // mergeInsert: dedup by viewId — retry-safe (no duplicate vectors on retry)
          await table
            .mergeInsert("id")
            .whenMatchedUpdateAll()
            .whenNotMatchedInsertAll()
            .execute(liveRecords.map((r) => ({ ...r })));
        } else {
          await lanceDb.createTable(
            "embeddings",
            liveRecords.map((r) => ({ ...r })),
          );
        }
      },
      { label: "LanceDB write" },
    );

    // Mark works as embedding-ready after successful LanceDB write
    const embeddedWorkIds = [...new Set(liveRecords.map((r) => r.workId))];
    if (embeddedWorkIds.length > 0) {
      db.update(works).set({ embeddingStatus: "ready" }).where(inArray(works.id, embeddedWorkIds)).run();
    }
  } finally {
    for (const lock of locks) lock.release();
  }
}

/**
 * Remove orphan LanceDB vectors for works whose embedding failed partway.
 * Collects viewIds from SQLite before deletion, then deletes from LanceDB.
 */
export async function cleanupLanceDbForWorks(workIds: string[]): Promise<void> {
  if (workIds.length === 0) return;

  // Collect viewIds BEFORE they're deleted from SQLite
  const viewIds = db
    .select({ id: retrievalViews.id })
    .from(retrievalViews)
    .where(inArray(retrievalViews.workId, workIds))
    .all()
    .map((r) => r.id);

  if (viewIds.length === 0) return;

  try {
    const lanceDb = await getLanceDb();
    const tableNames = await lanceDb.tableNames();
    if (!tableNames.includes("embeddings")) return;

    const table = await lanceDb.openTable("embeddings");
    const BATCH_SIZE = 500;
    for (let i = 0; i < viewIds.length; i += BATCH_SIZE) {
      const safe = viewIds.slice(i, i + BATCH_SIZE).filter((id) => /^[\w-]+$/.test(id));
      if (safe.length === 0) continue;
      const inClause = safe.map((id) => `'${id}'`).join(", ");
      await table.delete(`id IN (${inClause})`);
    }
    console.log(`[Ingestion] Cleaned ${viewIds.length} orphan LanceDB vectors for ${workIds.length} failed works`);
  } catch (err) {
    // Best-effort — startup orphan cleanup will catch anything we miss
    console.warn(`[Ingestion] LanceDB orphan cleanup failed: ${(err as Error).message}`);
  }
}

function chunkText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const OVERLAP = 200;
  const chunks: string[] = [];
  let pos = 0;
  while (pos < text.length) {
    const end = Math.min(pos + maxChars, text.length);
    chunks.push(text.slice(pos, end));
    if (end >= text.length) break;
    pos = end - OVERLAP;
  }
  return chunks;
}
