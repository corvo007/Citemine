import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { eq, and } from "drizzle-orm";

/** Check if a work already exists by DOI or title fingerprint within a library */
export function findExistingWork(doi: string | null, fingerprint: string | null, libraryId: string): string | null {
  if (doi != null) {
    const existing = db
      .select({ id: works.id })
      .from(works)
      .where(and(eq(works.doi, doi), eq(works.libraryId, libraryId)))
      .get();
    if (existing != null) return existing.id;
  }
  if (fingerprint != null) {
    const existing = db
      .select({ id: works.id })
      .from(works)
      .where(and(eq(works.titleFingerprint, fingerprint), eq(works.libraryId, libraryId)))
      .get();
    if (existing != null) return existing.id;
  }
  return null;
}

/** Get embedding status for a work (used by cleanup logic) */
export function getWorkEmbeddingStatus(workId: string): string | null {
  const row = db.select({ status: works.embeddingStatus }).from(works).where(eq(works.id, workId)).get();
  return row?.status ?? null;
}

/**
 * Cross-library content reuse: find any work with the given DOI that has a contentHash.
 * Used to skip PDF download when another library already has the same paper.
 */
export function findCrossLibraryContent(doi: string): { contentHash: string } | null {
  if (doi.length === 0) return null;
  const row = db.select({ contentHash: works.contentHash }).from(works).where(eq(works.doi, doi)).get();
  if (row?.contentHash == null) return null;
  return { contentHash: row.contentHash };
}

/** Write acquisition observability metadata to an existing work row */
export function updateAcquisitionMetadata(
  workId: string,
  fulltextSource: string,
  acquisitionTrace?: Array<{ provider: string; success: boolean; error?: string; durationMs?: number }>,
): void {
  db.update(works)
    .set({
      fulltextSource,
      acquisitionTrace: acquisitionTrace != null ? JSON.stringify(acquisitionTrace) : null,
    })
    .where(eq(works.id, workId))
    .run();
}
