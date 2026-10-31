import { log } from "@/Lib/Logger";
import { clearStagingDirs, removeContentFiles } from "@/Services/Ingestion/ContentStore";
import { deleteOrphanWorks, deleteStalePendingWorks, type RemovedWork } from "@/Services/Ingestion/IngestionRepository";

/**
 * Startup upkeep of works: the works that should go, with the files they stored. A work's PDF and
 * media are named by its content hash, which no other work can hold (unique index), so they go with
 * the work. PDFs still staged for ingestion go too: no run survives a restart to ingest them.
 */
export function maintainWorksAtStartup(): void {
  cleanupOrphanWorks();
  recoverStalePendingWorks();
  clearStagedPdfs();
}

/** Works no library tags any more: deleting a library or a paper's last tag leaves them for here. */
function cleanupOrphanWorks(): void {
  const removed = deleteOrphanWorks();
  if (removed.length === 0) return;
  const pdfs = removeStoredContent(removed);
  log.info({ module: "DB" }, `Cleaned ${removed.length} orphan works (no library tags) and ${pdfs} stored PDFs`);
}

/** Works a crashed session left "pending": rows written, vectors not. */
function recoverStalePendingWorks(): void {
  const removed = deleteStalePendingWorks();
  if (removed.length === 0) return;
  const pdfs = removeStoredContent(removed);
  log.info({ module: "DB" }, `Cleaned ${removed.length} stale pending works and ${pdfs} stored PDFs`);
}

/** Downloads, uploads and copies the last session staged and did not ingest (it stopped or crashed). */
function clearStagedPdfs(): void {
  const removed = clearStagingDirs();
  if (removed > 0) log.info({ module: "DB" }, `Cleaned ${removed} staged files a previous session did not ingest`);
}

function removeStoredContent(removed: readonly RemovedWork[]): number {
  return removed.filter((work) => work.contentHash != null && removeContentFiles(work.contentHash)).length;
}
