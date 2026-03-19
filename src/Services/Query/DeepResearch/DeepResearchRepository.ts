import { db, getLanceDb } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, journalQualityCache } from "@/DB/Schema";
import { eq, and, inArray, asc, gte, lte } from "drizzle-orm";
import type { PaperMetadata, CorpusOverview } from "@/Types/DeepResearch";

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
    impactFactor: jq?.impactFactor ?? null,
    quartile: jq?.sciQuartile ?? null,
    citationCount: work.citationCount ?? null,
    abstract: null,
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
    .catch((err) => console.warn(`[DR] LanceDB cleanup failed for ${paperId}: ${(err as Error).message}`));
}

// ── Full text read (page-ordered chunks) ────────────────────

export interface FullTextReadRow {
  id: string;
  objectId: string;
  workId: string;
  content: string;
  objectType: string | null;
  pageNum: number | null;
  workTitle: string | null;
  workJournal: string | null;
  workYear: number | null;
  workDoi: string | null;
}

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

// ── Get S2 paper ID from works table ────────────────────────

export function getWorkS2Id(paperId: string): string | null {
  const work = db.select({ doi: works.doi }).from(works).where(eq(works.id, paperId)).get();
  return work?.doi ?? null;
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
    impactFactor: null,
    quartile: null,
    citationCount: w.citationCount ?? null,
    abstract: null,
    fullTextAvailable: w.embeddingStatus === "ready",
  }));
}
