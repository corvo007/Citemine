import { db, getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, journalQualityCache, paperReferences } from "@/DB/Schema";
import { eq, and, inArray, asc, gte, lte, count } from "drizzle-orm";
import {
  cachedReferenceSchema,
  type PaperMetadata,
  type CorpusOverview,
  type FullTextReadRow,
  type CachedReference,
  type CacheReferenceInput,
} from "@/Types/Library";

// ── Single paper metadata ───────────────────────────────────

export function getPaperMetadata(paperId: string, libraryId: string): PaperMetadata | null {
  const work = db
    .select()
    .from(works)
    .where(and(eq(works.id, paperId), eq(works.libraryId, libraryId)))
    .get();
  if (work == null) return null;

  const jq =
    work.journal != null
      ? db
          .select()
          .from(journalQualityCache)
          .where(eq(journalQualityCache.journalName, work.journal.toLowerCase().trim()))
          .get()
      : undefined;

  return {
    paperId: work.id,
    title: work.title ?? "Untitled",
    journal: work.journal ?? "Unknown",
    year: work.year ?? 0,
    doi: work.doi ?? null,
    impactFactor: work.impactFactor ?? jq?.impactFactor ?? null,
    quartile: work.sciQuartile ?? jq?.sciQuartile ?? null,
    citationCount: work.citationCount ?? null,
    abstract: work.abstract ?? null,
    fullTextAvailable: work.embeddingStatus === "ready",
  };
}

// ── Corpus overview ─────────────────────────────────────────

export function getCorpusOverview(libraryId: string): CorpusOverview {
  const allWorks = db.select().from(works).where(eq(works.libraryId, libraryId)).all();

  const fullText = allWorks.filter((w) => w.embeddingStatus === "ready").length;
  const byYear: Record<string, number> = {};
  const byJournalTier: Record<string, number> = {};
  const journalCounts: Record<string, number> = {};

  for (const w of allWorks) {
    const yr = w.year != null ? String(w.year) : "unknown";
    byYear[yr] = (byYear[yr] ?? 0) + 1;

    const tier = w.sourceQuality != null ? `tier${w.sourceQuality}` : "unrated";
    byJournalTier[tier] = (byJournalTier[tier] ?? 0) + 1;

    if (w.journal != null) journalCounts[w.journal] = (journalCounts[w.journal] ?? 0) + 1;
  }

  return {
    totalPapers: allWorks.length,
    fullText,
    abstractOnly: allWorks.length - fullText,
    byJournalTier,
    byYear,
    topJournals: Object.entries(journalCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name]) => name),
    recentSearchQueries: [],
  };
}

// ── Remove paper from library ───────────────────────────────

export function removePaperFromLibrary(paperId: string, libraryId: string): void {
  db.transaction((tx) => {
    tx.delete(retrievalViews)
      .where(
        inArray(
          retrievalViews.objectId,
          tx.select({ id: evidenceObjects.id }).from(evidenceObjects).where(eq(evidenceObjects.workId, paperId)),
        ),
      )
      .run();
    tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, paperId)).run();
    tx.delete(works)
      .where(and(eq(works.id, paperId), eq(works.libraryId, libraryId)))
      .run();
  });

  // Best-effort LanceDB cleanup
  getLanceDb()
    .then(async (lanceDb) => {
      const tableNames = await lanceDb.tableNames();
      if (tableNames.includes("embeddings")) {
        const table = await lanceDb.openTable("embeddings");
        await table.delete(`workId = '${paperId.replace(/'/g, "''")}'`);
      }
    })
    .catch((err) => console.warn(`[Library] LanceDB cleanup failed for ${paperId}: ${(err as Error).message}`));
}

// ── Full text read (page-ordered chunks) ────────────────────

export function readPaperChunks(
  paperIds: string[],
  topK: number,
  startPage?: number,
  endPage?: number,
): FullTextReadRow[] {
  return db
    .select({
      id: retrievalViews.id,
      objectId: retrievalViews.objectId,
      workId: retrievalViews.workId,
      content: retrievalViews.content,
      objectType: retrievalViews.objectType,
      pageNum: evidenceObjects.pageNum,
      workTitle: works.title,
      workJournal: works.journal,
      workYear: works.year,
      workDoi: works.doi,
    })
    .from(retrievalViews)
    .innerJoin(evidenceObjects, eq(evidenceObjects.id, retrievalViews.objectId))
    .innerJoin(works, eq(works.id, retrievalViews.workId))
    .where(
      and(
        inArray(retrievalViews.workId, paperIds),
        startPage != null ? gte(evidenceObjects.pageNum, startPage) : undefined,
        endPage != null ? lte(evidenceObjects.pageNum, endPage) : undefined,
      ),
    )
    .orderBy(asc(evidenceObjects.pageNum))
    .limit(topK)
    .all();
}

// ── Get S2-compatible paper ID from works table ──────────────
// Returns s2_id if available, else "DOI:{doi}", else null.
// Result can be passed directly to S2 API without further transformation.

export function getWorkS2Id(paperId: string): string | null {
  const work = db.select({ s2Id: works.s2Id, doi: works.doi }).from(works).where(eq(works.id, paperId)).get();
  if (work == null) return null;
  if (work.s2Id != null) return work.s2Id;
  if (work.doi != null) return `DOI:${work.doi}`;
  return null;
}

// ── List all paper metadata in library ──────────────────────

export function listLibraryPapers(libraryId: string): PaperMetadata[] {
  const allWorks = db.select().from(works).where(eq(works.libraryId, libraryId)).all();
  return allWorks.map((w) => ({
    paperId: w.id,
    title: w.title ?? "Untitled",
    journal: w.journal ?? "Unknown",
    year: w.year ?? 0,
    doi: w.doi ?? null,
    impactFactor: w.impactFactor ?? null,
    quartile: w.sciQuartile ?? null,
    citationCount: w.citationCount ?? null,
    abstract: w.abstract ?? null,
    fullTextAvailable: w.embeddingStatus === "ready",
  }));
}

// ── Count works in a library ─────────────────────────────────

export function getLibraryWorkCount(libraryId: string): number {
  return db.select({ n: count() }).from(works).where(eq(works.libraryId, libraryId)).get()?.n ?? 0;
}

// ── Paper references cache ───────────────────────────────────

export function getCachedReferences(workId: string): CachedReference[] {
  const rows = db.select().from(paperReferences).where(eq(paperReferences.workId, workId)).all();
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
  db.transaction((tx) => {
    for (const [i, ref] of refs.entries()) {
      tx.insert(paperReferences)
        .values({
          id: crypto.randomUUID(),
          workId,
          refIndex: ref.refIndex ?? i,
          citedDoi: ref.citedDoi ?? null,
          citedS2Id: ref.citedS2Id ?? null,
          citedTitle: ref.citedTitle,
          citedAuthors: ref.citedAuthors != null ? JSON.stringify(ref.citedAuthors) : null,
          citedYear: ref.citedYear ?? null,
          citedJournal: ref.citedJournal ?? null,
          source,
        })
        .run();
    }
  });
}
