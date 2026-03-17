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
