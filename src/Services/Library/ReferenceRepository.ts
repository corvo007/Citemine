import { db } from "@/DB/Client";
import { generateId } from "@/Lib/IdGenerator";
import { paperReferences } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { cachedReferenceSchema, type CachedReference, type CacheReferenceInput } from "@/Types/Library";

/** The outgoing references fetched for a paper, kept so a second lookup needs no provider call. */
export function getCachedReferences(workId: string): CachedReference[] {
  const rows = db
    .select({
      refIndex: paperReferences.refIndex,
      citedDoi: paperReferences.citedDoi,
      citedS2Id: paperReferences.citedS2Id,
      citedTitle: paperReferences.citedTitle,
      citedAuthors: paperReferences.citedAuthors,
      citedYear: paperReferences.citedYear,
      citedJournal: paperReferences.citedJournal,
      source: paperReferences.source,
    })
    .from(paperReferences)
    .where(eq(paperReferences.workId, workId))
    .all();
  return rows.map((r) =>
    cachedReferenceSchema.parse({
      refIndex: r.refIndex,
      citedDoi: r.citedDoi,
      citedS2Id: r.citedS2Id,
      citedTitle: r.citedTitle,
      citedAuthors: r.citedAuthors != null ? JSON.parse(r.citedAuthors) : null,
      citedYear: r.citedYear,
      citedJournal: r.citedJournal,
      source: r.source,
    }),
  );
}

export function cacheReferences(workId: string, refs: CacheReferenceInput[], source: string): void {
  if (refs.length === 0) return;
  const allValues = refs.map((ref, i) => ({
    id: generateId(),
    workId,
    refIndex: ref.refIndex ?? i,
    citedDoi: ref.citedDoi ?? null,
    citedS2Id: ref.citedS2Id ?? null,
    citedTitle: ref.citedTitle,
    citedAuthors: ref.citedAuthors != null ? JSON.stringify(ref.citedAuthors) : null,
    citedYear: ref.citedYear ?? null,
    citedJournal: ref.citedJournal ?? null,
    source,
  }));
  // SQLite parameter limit: 10 columns a row
  const BATCH = Math.floor(900 / 10);
  db.transaction((tx) => {
    for (let i = 0; i < allValues.length; i += BATCH) {
      tx.insert(paperReferences)
        .values(allValues.slice(i, i + BATCH))
        .run();
    }
  });
}
