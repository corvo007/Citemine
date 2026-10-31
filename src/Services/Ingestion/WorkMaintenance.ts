import { log } from "@/Lib/Logger";
import { removeContentFiles } from "@/Services/Ingestion/ContentStore";
import {
  deleteOrphanWorks,
  deleteStalePendingWorks,
  relocateStoredPdfs,
  type RemovedWork,
} from "@/Services/Ingestion/IngestionRepository";

/**
 * Startup upkeep of works: stored PDF locations in today's form, then the works that should go, with
 * the files they stored. A work's PDF and media are named by its content hash, which no other work
 * can hold (unique index), so they go with the work.
 */
export function maintainWorksAtStartup(): void {
  const relocated = relocateStoredPdfs();
  if (relocated > 0) log.info({ module: "DB" }, `Stored ${relocated} PDF locations relative to the data directory`);
  cleanupOrphanWorks();
  recoverStalePendingWorks();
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

function removeStoredContent(removed: readonly RemovedWork[]): number {
  return removed.filter((work) => work.contentHash != null && removeContentFiles(work.contentHash)).length;
}
