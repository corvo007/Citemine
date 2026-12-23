import { log } from "@/Lib/Logger";
import { clearStagingDirs, pruneStaleOcrCache, removeContentFiles } from "@/Services/Ingestion/ContentStore";
import {
  batchEmbedChunk,
  cleanupLanceDbForWorks,
  hasEmbeddableText,
  listVectorIds,
} from "@/Services/Ingestion/EmbeddingWriter";
import {
  deleteWorks,
  fetchPendingEmbeddingsByViewIds,
  listHeldContentHashes,
  listIndexedWorkIds,
  listOrphanWorks,
  listReextractingWorkIds,
  listStalePendingWorks,
  listTextViewsForWorks,
  markWorksEmbedded,
  type RemovedWork,
} from "@/Services/Ingestion/IngestionRepository";
import { getSettings, isReindexRequired } from "@/Services/Settings";
import type { PendingEmbedding } from "@/Types/Retrieval";

const WORK_SCAN_BATCH_SIZE = 200;

/**
 * Startup upkeep of works: the works that should go, with their vectors and the files they stored. A
 * work's PDF and media are named by its content hash, which no other work can hold (unique index), so
 * they go with the work; its OCR cache stays for the same PDF ingested again. PDFs still staged for
 * ingestion go too (no run survives a restart to ingest them), and OCR cache from earlier extraction versions.
 */
export async function maintainWorksAtStartup(): Promise<void> {
  // Works no library tags any more: deleting a library or a paper's last tag leaves them for here.
  await removeWorks(listOrphanWorks(), "orphan works (no library tags)");
  // Works a crashed session left "pending": rows written, vectors not all.
  // Works in "reextracting" are deliberately excluded here and repaired by repairMissingVectors().
  await removeWorks(listStalePendingWorks(), "stale pending works");
  clearStagedPdfs();
  pruneOcrCache();
}

export interface MissingVectorRepairReport {
  scannedViews: number;
  missingViews: number;
  affectedWorks: number;
  repairedViews: number;
  promotedWorks: number;
  skippedReason?: string;
  durationMs: number;
}

/**
 * Non-destructive startup consistency check for "ready" and "reextracting" works.
 *
 * Compares SQLite text retrieval views against actual LanceDB vector ids in chunked scans (yielding
 * between SQLite chunks so the event loop stays responsive). Never deletes any work:
 * - "reextracting" works whose vectors are already complete are promoted to "ready".
 * - Missing embeddable text views are backfilled sequentially via batchEmbedChunk (which enforces
 *   write-table routing, embedding identity compatibility, and live-work guards).
 * - If a reindex is required, or if the vector table is missing/empty while indexed works exist,
 *   backfill is skipped with a warning instead of silently re-embedding the whole corpus.
 */
export async function repairMissingVectors(opts?: { signal?: AbortSignal }): Promise<MissingVectorRepairReport> {
  const t0 = Date.now();
  const base = (): MissingVectorRepairReport => ({
    scannedViews: 0,
    missingViews: 0,
    affectedWorks: 0,
    repairedViews: 0,
    promotedWorks: 0,
    durationMs: Date.now() - t0,
  });

  if (isReindexRequired()) {
    log.debug({ module: "DB" }, "Skipping missing-vector check: reindex is required");
    return { ...base(), skippedReason: "reindex_required" };
  }

  const indexedWorkIds = listIndexedWorkIds();
  if (indexedWorkIds.length === 0) return base();

  const vectorIds = await listVectorIds();
  if (vectorIds == null || vectorIds.size === 0) {
    const sample = listTextViewsForWorks(indexedWorkIds.slice(0, WORK_SCAN_BATCH_SIZE));
    if (sample.length > 0) {
      log.warn(
        { module: "DB" },
        "Active LanceDB vector table is missing or empty while indexed works exist; run reindex to rebuild vectors",
      );
      return { ...base(), skippedReason: "empty_vector_table" };
    }
    return base();
  }

  let scannedViews = 0;
  const candidateMissingIds: string[] = [];
  const worksWithMissingCandidates = new Set<string>();

  for (let i = 0; i < indexedWorkIds.length; i += WORK_SCAN_BATCH_SIZE) {
    opts?.signal?.throwIfAborted();
    const chunk = listTextViewsForWorks(indexedWorkIds.slice(i, i + WORK_SCAN_BATCH_SIZE));
    scannedViews += chunk.length;
    for (const row of chunk) {
      if (!vectorIds.has(row.viewId)) {
        candidateMissingIds.push(row.viewId);
        worksWithMissingCandidates.add(row.workId);
      }
    }
    if (i + WORK_SCAN_BATCH_SIZE < indexedWorkIds.length) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  const reextractingSet = new Set(listReextractingWorkIds());
  let promotedWorks = 0;

  // Reextracting works with zero missing views (e.g. after a reindex finished) can become ready immediately.
  const readyImmediately = [...reextractingSet].filter((id) => !worksWithMissingCandidates.has(id));
  if (readyImmediately.length > 0) {
    markWorksEmbedded(readyImmediately);
    promotedWorks += readyImmediately.length;
    for (const id of readyImmediately) reextractingSet.delete(id);
  }

  if (candidateMissingIds.length === 0) {
    if (promotedWorks > 0) {
      log.info(
        { module: "DB" },
        `Promoted ${promotedWorks} reextracting work(s) whose vectors are already complete (${Date.now() - t0} ms)`,
      );
    }
    return {
      scannedViews,
      missingViews: 0,
      affectedWorks: 0,
      repairedViews: 0,
      promotedWorks,
      durationMs: Date.now() - t0,
    };
  }

  // Fetch full rows only for missing candidates and drop views that EmbeddingWriter intentionally skips.
  const missingByWork = new Map<string, PendingEmbedding[]>();
  const fetched = fetchPendingEmbeddingsByViewIds(candidateMissingIds);
  for (const row of fetched) {
    if (!hasEmbeddableText(row.text)) continue;
    const list = missingByWork.get(row.workId);
    if (list != null) list.push(row);
    else missingByWork.set(row.workId, [row]);
  }

  // Reextracting works whose only absent views were non-embeddable text can also become ready now.
  const nonEmbeddableOnlyReextracting = [...reextractingSet].filter((id) => !missingByWork.has(id));
  if (nonEmbeddableOnlyReextracting.length > 0) {
    markWorksEmbedded(nonEmbeddableOnlyReextracting);
    promotedWorks += nonEmbeddableOnlyReextracting.length;
    for (const id of nonEmbeddableOnlyReextracting) reextractingSet.delete(id);
  }

  const totalMissing = [...missingByWork.values()].reduce((sum, list) => sum + list.length, 0);
  if (totalMissing === 0) {
    return {
      scannedViews,
      missingViews: 0,
      affectedWorks: 0,
      repairedViews: 0,
      promotedWorks,
      durationMs: Date.now() - t0,
    };
  }

  const reextractingAffected = [...missingByWork.keys()].filter((id) => reextractingSet.has(id)).length;
  const readyAffected = missingByWork.size - reextractingAffected;
  log.warn(
    { module: "DB" },
    `Found ${totalMissing} missing vectors across ${missingByWork.size} work(s) (${readyAffected} ready, ${reextractingAffected} reextracting); backfilling in background`,
  );

  const batchSize = getSettings().embedding.batchSize ?? 64;
  let repairedViews = 0;
  let skippedReason: string | undefined;

  for (const [workId, rows] of missingByWork) {
    let workOk = true;
    for (let i = 0; i < rows.length; i += batchSize) {
      opts?.signal?.throwIfAborted();
      const slice = rows.slice(i, i + batchSize);
      try {
        await batchEmbedChunk(slice, undefined, opts?.signal);
        repairedViews += slice.length;
      } catch (err) {
        workOk = false;
        skippedReason = (err as Error).message;
        log.warn(
          { module: "DB" },
          `Startup missing-vector repair paused after ${repairedViews}/${totalMissing} views: ${skippedReason}`,
        );
        break;
      }
    }
    if (!workOk) break;
    if (reextractingSet.has(workId)) {
      markWorksEmbedded([workId]);
      promotedWorks++;
    }
  }

  const durationMs = Date.now() - t0;
  if (repairedViews > 0 || promotedWorks > 0) {
    log.info(
      { module: "DB" },
      `Missing-vector repair finished: ${repairedViews}/${totalMissing} views written, ${promotedWorks} reextracting work(s) promoted (${durationMs} ms)`,
    );
  }

  return {
    scannedViews,
    missingViews: totalMissing,
    affectedWorks: missingByWork.size,
    repairedViews,
    promotedWorks,
    skippedReason,
    durationMs,
  };
}

/** Cache an extraction-version bump left behind: never read again, whichever papers remain. */
function pruneOcrCache(): void {
  const { entries, bytes } = pruneStaleOcrCache(listHeldContentHashes());
  if (entries > 0)
    log.info(
      { module: "DB" },
      `Removed ${entries} OCR cache entries from earlier extraction versions (${Math.round(bytes / 1e6)} MB)`,
    );
}

/** Vectors before rows: when the vectors cannot be deleted the rows stay, unread, for the next start. */
async function removeWorks(removed: readonly RemovedWork[], what: string): Promise<void> {
  if (removed.length === 0) return;
  const vectors = await cleanupLanceDbForWorks(removed.map((work) => work.id));
  if (!vectors.ok) {
    log.warn({ module: "DB" }, `Kept ${removed.length} ${what} for the next start: ${vectors.error.message}`);
    return;
  }
  deleteWorks(removed.map((work) => work.id));
  const pdfs = removed.filter((work) => work.contentHash != null && removeContentFiles(work.contentHash)).length;
  log.info({ module: "DB" }, `Cleaned ${removed.length} ${what} and ${pdfs} stored PDFs`);
}

/** Downloads, uploads and copies the last session staged and did not ingest (it stopped or crashed). */
function clearStagedPdfs(): void {
  const removed = clearStagingDirs();
  if (removed > 0) log.info({ module: "DB" }, `Cleaned ${removed} staged files a previous session did not ingest`);
}
