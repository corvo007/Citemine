import { log } from "@/Lib/Logger";
import { clearStagingDirs, removeContentFiles } from "@/Services/Ingestion/ContentStore";
import { cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import {
  deleteWorks,
  listOrphanWorks,
  listStalePendingWorks,
  type RemovedWork,
} from "@/Services/Ingestion/IngestionRepository";

/**
 * Startup upkeep of works: the works that should go, with their vectors and the files they stored. A
 * work's PDF and media are named by its content hash, which no other work can hold (unique index), so
 * they go with the work. PDFs still staged for ingestion go too: no run survives a restart to ingest them.
 */
export async function maintainWorksAtStartup(): Promise<void> {
  // Works no library tags any more: deleting a library or a paper's last tag leaves them for here.
  await removeWorks(listOrphanWorks(), "orphan works (no library tags)");
  // Works a crashed session left "pending": rows written, vectors not all.
  await removeWorks(listStalePendingWorks(), "stale pending works");
  clearStagedPdfs();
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
