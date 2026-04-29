import { z } from "zod";
import { db, getLanceDb } from "@/DB/Client";
import { generateId } from "@/Lib/IdGenerator";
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
import { log } from "@/Lib/Logger";
import { getReadTableName, getWriteTableName } from "@/Lib/EmbeddingTableRouter";

// ── Single paper metadata ───────────────────────────────────

export function getPaperMetadata(paperId: string, libraryId: string): PaperMetadata | null {
  const work = db
    .select({
      id: works.id,
      title: works.title,
      journal: works.journal,
      year: works.year,
      doi: works.doi,
      impactFactor: works.impactFactor,
      sciQuartile: works.sciQuartile,
      citationCount: works.citationCount,
      abstract: works.abstract,
      authors: works.authors,
      embeddingStatus: works.embeddingStatus,
      isRetracted: works.isRetracted,
      paperType: works.paperType,
      volume: works.volume,
      issue: works.issue,
      pages: works.pages,
    })
    .from(works)
    .where(and(eq(works.id, paperId), eq(works.libraryId, libraryId)))
    .get();
  if (work == null) return null;

  const jq =
    work.journal != null
      ? db
          .select({
            impactFactor: journalQualityCache.impactFactor,
            sciQuartile: journalQualityCache.sciQuartile,
          })
          .from(journalQualityCache)
          .where(eq(journalQualityCache.journalName, work.journal.toLowerCase().trim()))
          .get()
      : undefined;

  let authors: string[] = [];
  if (work.authors != null) {
    try {
      authors = z.array(z.string()).catch([]).parse(JSON.parse(work.authors));
    } catch {
      /* keep empty */
    }
  }

  return {
    paperId: work.id,
    title: work.title ?? "Untitled",
    authors,
    journal: work.journal ?? "Unknown",
    year: work.year ?? 0,
    doi: work.doi ?? null,
    impactFactor: work.impactFactor ?? jq?.impactFactor ?? null,
    quartile: work.sciQuartile ?? jq?.sciQuartile ?? null,
    citationCount: work.citationCount ?? null,
    abstract: work.abstract ?? null,
    fullTextAvailable: work.embeddingStatus === "ready",
    isRetracted: work.isRetracted === 1,
    paperType: work.paperType ?? null,
    volume: work.volume ?? null,
    issue: work.issue ?? null,
    pages: work.pages ?? null,
  };
}

// ── Batch paper metadata (N+1 → 1 query per library) ──────

export function batchGetPaperMetadata(paperIds: string[], libraryIds: string[]): Map<string, PaperMetadata> {
  const result = new Map<string, PaperMetadata>();
  if (paperIds.length === 0) return result;

  for (const libId of libraryIds) {
    // Only look up IDs we haven't resolved yet
    const missing = paperIds.filter((id) => !result.has(id));
    if (missing.length === 0) break;

    const BATCH = Math.floor(900 / 17); // 17 columns in projection, stay under SQLITE_MAX_VARIABLE_NUMBER
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      const rows = db
        .select({
          id: works.id,
          title: works.title,
          journal: works.journal,
          year: works.year,
          doi: works.doi,
          impactFactor: works.impactFactor,
          sciQuartile: works.sciQuartile,
          citationCount: works.citationCount,
          abstract: works.abstract,
          authors: works.authors,
          embeddingStatus: works.embeddingStatus,
          isRetracted: works.isRetracted,
          paperType: works.paperType,
          volume: works.volume,
          issue: works.issue,
          pages: works.pages,
        })
        .from(works)
        .where(and(inArray(works.id, batch), eq(works.libraryId, libId)))
        .all();

      // Batch-fetch journal quality for all journals in this chunk (avoid N+1)
      const journalNames = [
        ...new Set(
          rows.map((w) => w.journal?.toLowerCase().trim()).filter((j): j is string => j != null && j.length > 0),
        ),
      ];
      const jqMap = new Map<string, { impactFactor: number | null; sciQuartile: string | null }>();
      if (journalNames.length > 0) {
        const jqRows = db
          .select({
            journalName: journalQualityCache.journalName,
            impactFactor: journalQualityCache.impactFactor,
            sciQuartile: journalQualityCache.sciQuartile,
          })
          .from(journalQualityCache)
          .where(inArray(journalQualityCache.journalName, journalNames))
          .all();
        for (const r of jqRows) jqMap.set(r.journalName, r);
      }

      for (const w of rows) {
        if (result.has(w.id)) continue;
        let authors: string[] = [];
        if (w.authors != null) {
          try {
            authors = z.array(z.string()).catch([]).parse(JSON.parse(w.authors));
          } catch {
            /* keep empty */
          }
        }
        const jq = w.journal != null ? jqMap.get(w.journal.toLowerCase().trim()) : undefined;
        result.set(w.id, {
          paperId: w.id,
          title: w.title ?? "Untitled",
          authors,
          journal: w.journal ?? "Unknown",
          year: w.year ?? 0,
          doi: w.doi ?? null,
          impactFactor: w.impactFactor ?? jq?.impactFactor ?? null,
          quartile: w.sciQuartile ?? jq?.sciQuartile ?? null,
          citationCount: w.citationCount ?? null,
          abstract: w.abstract ?? null,
          fullTextAvailable: w.embeddingStatus === "ready",
          isRetracted: w.isRetracted === 1,
          paperType: w.paperType ?? null,
          volume: w.volume ?? null,
          issue: w.issue ?? null,
          pages: w.pages ?? null,
        });
      }
    }
  }
  return result;
}

// ── Corpus overview ─────────────────────────────────────────

export function getCorpusOverview(libraryId: string): CorpusOverview {
  const libFilter = eq(works.libraryId, libraryId);

  // SQL aggregation — 5 focused queries instead of SELECT * + JS loops
  const totalPapers = db.select({ n: count() }).from(works).where(libFilter).get()?.n ?? 0;
  const fullText =
    db
      .select({ n: count() })
      .from(works)
      .where(and(libFilter, eq(works.embeddingStatus, "ready")))
      .get()?.n ?? 0;

  const yearRows = db.select({ year: works.year, n: count() }).from(works).where(libFilter).groupBy(works.year).all();
  const byYear: Record<string, number> = {};
  for (const r of yearRows) byYear[r.year != null ? String(r.year) : "unknown"] = r.n;

  const tierRows = db
    .select({ tier: works.sourceQuality, n: count() })
    .from(works)
    .where(libFilter)
    .groupBy(works.sourceQuality)
    .all();
  const byJournalTier: Record<string, number> = {};
  for (const r of tierRows) byJournalTier[r.tier != null ? `tier${r.tier}` : "unrated"] = r.n;

  const journalRows = db
    .select({ journal: works.journal, n: count() })
    .from(works)
    .where(libFilter)
    .groupBy(works.journal)
    .all()
    .filter((r) => r.journal != null);
  journalRows.sort((a, b) => b.n - a.n);

  return {
    totalPapers,
    fullText,
    abstractOnly: totalPapers - fullText,
    byJournalTier,
    byYear,
    topJournals: journalRows.slice(0, 10).map((r) => r.journal ?? ""),
    recentSearchQueries: [],
  };
}

// ── Language distribution ──────────────────────────────────

/** Get the language distribution of papers in a library. Returns e.g. { en: 50, zh: 30 } */
export function getLanguageDistribution(libraryId: string): Record<string, number> {
  const rows = db
    .select({ language: works.language, n: count() })
    .from(works)
    .where(eq(works.libraryId, libraryId))
    .groupBy(works.language)
    .all();

  const result: Record<string, number> = {};
  for (const r of rows) {
    result[r.language ?? "unknown"] = r.n;
  }
  return result;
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

  // Best-effort LanceDB cleanup — validate paperId format to prevent filter injection
  // Clean both active and shadow tables during reindex to prevent ghost vectors after cutover.
  if (!/^[\w-]+$/.test(paperId)) return;
  getLanceDb()
    .then(async (lanceDb) => {
      const tableNames = await lanceDb.tableNames();
      const safePaperId = paperId.replace(/'/g, "''");
      for (const tbl of [getReadTableName(), getWriteTableName()]) {
        if (!tableNames.includes(tbl)) continue;
        const table = await lanceDb.openTable(tbl);
        await table.delete(`workId = '${safePaperId}'`);
      }
    })
    .catch((err) =>
      log.warn({ module: "Library" }, `LanceDB cleanup failed for ${paperId}: ${(err as Error).message}`),
    );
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
  if (work.doi != null) {
    // S2 expects "DOI:10.xxx/yyy", not "DOI:https://doi.org/10.xxx/yyy"
    const cleanDoi = work.doi.replace(/^https?:\/\/doi\.org\//i, "");
    return `DOI:${cleanDoi}`;
  }
  return null;
}

// ── List all paper metadata in library ──────────────────────

export function listLibraryPapers(libraryId: string): PaperMetadata[] {
  return db
    .select({
      id: works.id,
      title: works.title,
      journal: works.journal,
      year: works.year,
      doi: works.doi,
      impactFactor: works.impactFactor,
      sciQuartile: works.sciQuartile,
      citationCount: works.citationCount,
      abstract: works.abstract,
      authors: works.authors,
      embeddingStatus: works.embeddingStatus,
      isRetracted: works.isRetracted,
      paperType: works.paperType,
      volume: works.volume,
      issue: works.issue,
      pages: works.pages,
    })
    .from(works)
    .where(eq(works.libraryId, libraryId))
    .all()
    .map((w) => {
      let authors: string[] = [];
      if (w.authors != null) {
        try {
          authors = z.array(z.string()).catch([]).parse(JSON.parse(w.authors));
        } catch {
          /* keep empty */
        }
      }
      return {
        paperId: w.id,
        title: w.title ?? "Untitled",
        authors,
        journal: w.journal ?? "Unknown",
        year: w.year ?? 0,
        doi: w.doi ?? null,
        impactFactor: w.impactFactor ?? null,
        quartile: w.sciQuartile ?? null,
        citationCount: w.citationCount ?? null,
        abstract: w.abstract ?? null,
        fullTextAvailable: w.embeddingStatus === "ready",
        isRetracted: w.isRetracted === 1,
        paperType: w.paperType ?? null,
        volume: w.volume ?? null,
        issue: w.issue ?? null,
        pages: w.pages ?? null,
      };
    });
}

// ── Count works in a library ─────────────────────────────────

export function getLibraryWorkCount(libraryId: string): number {
  return db.select({ n: count() }).from(works).where(eq(works.libraryId, libraryId)).get()?.n ?? 0;
}

// ── Paper references cache ───────────────────────────────────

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
  // Batch insert (10 cols × 50 rows = 500 params < SQLITE_MAX_VARIABLE_NUMBER)
  const BATCH = 50;
  db.transaction((tx) => {
    for (let i = 0; i < allValues.length; i += BATCH) {
      tx.insert(paperReferences)
        .values(allValues.slice(i, i + BATCH))
        .run();
    }
  });
}

// ── Source breakdown (for stats) ─────────────────────────────

export function getPaperSourceBreakdown(libraryId: string): Array<{ mode: string | null; count: number }> {
  return db
    .select({ mode: works.sourceMode, count: count() })
    .from(works)
    .where(eq(works.libraryId, libraryId))
    .groupBy(works.sourceMode)
    .all();
}

// ── Paper count per library (for library list) ──────────────

export function getPaperCountByLibrary(): Map<string, number> {
  const rows = db.select({ libraryId: works.libraryId, count: count() }).from(works).groupBy(works.libraryId).all();
  return new Map(rows.map((r) => [r.libraryId, r.count]));
}
