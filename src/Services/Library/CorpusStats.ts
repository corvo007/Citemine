/** Library and corpus statistics: overview, language distribution, work counts and source breakdown. */

import { db } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { eq, and, inArray, count, or, isNull, countDistinct } from "drizzle-orm";
import { type CorpusOverview, type LibraryScope } from "@/Types/Library";
import { normalizeMetadataString } from "@/Lib/Paper/WorkIdentity";
import { journalQualityKey, journalGroupKey } from "@/Lib/Paper/MetadataText";
import { libraryFilter } from "@/Services/Library/PaperRepository";

// ── Corpus overview ─────────────────────────────────────────

export function getCorpusOverview(libraryId: string | null): CorpusOverview {
  const libFilter = libraryFilter(libraryId);

  // SQL aggregation — 5 focused queries instead of SELECT * + JS loops
  const totalPapers = db.select({ n: count() }).from(works).where(libFilter).get()?.n ?? 0;
  const fullText =
    db
      .select({ n: count() })
      .from(works)
      .where(
        and(
          libFilter,
          or(
            inArray(works.fulltextSource, ["html_api", "pdf_ocr", "cross_library"]),
            and(isNull(works.fulltextSource), eq(works.embeddingStatus, "ready")),
          ),
        ),
      )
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

  // One entry per journal however its sources spell it. It is named by its most frequent spelling,
  // preferring one the grouping leaves as is (the publisher's title over NLM's "The …", " : subtitle").
  const journals = new Map<string, { journal: string; count: number; rank: [number, number] }>();
  for (const r of db
    .select({ journal: works.journal, n: count() })
    .from(works)
    .where(libFilter)
    .groupBy(works.journal)
    .all()) {
    const journal = normalizeMetadataString(r.journal);
    if (journal == null) continue;
    const key = journalGroupKey(journal);
    const rank: [number, number] = [key === journalQualityKey(journal) ? 1 : 0, r.n];
    const entry = journals.get(key);
    if (entry == null) journals.set(key, { journal, count: r.n, rank });
    else {
      entry.count += r.n;
      if (rank[0] > entry.rank[0] || (rank[0] === entry.rank[0] && rank[1] > entry.rank[1]))
        Object.assign(entry, { journal, rank });
    }
  }

  return {
    totalPapers,
    fullText,
    abstractOnly: totalPapers - fullText,
    byJournalTier,
    byYear,
    topJournals: [...journals.values()]
      .sort((a, b) => b.count - a.count || a.journal.localeCompare(b.journal))
      .slice(0, 10)
      .map(({ journal, count }) => ({ journal, count })),
    recentSearchQueries: [],
  };
}

// ── Language distribution ──────────────────────────────────

/** The language distribution of the papers a scope reads. Returns e.g. { en: 50, zh: 30 } */
export function getLanguageDistribution(scope: LibraryScope): Record<string, number> {
  if (scope !== "all" && scope.length === 0) return {};
  const tagged = db.select({ workId: libraryWorks.workId }).from(libraryWorks);
  const rows = db
    .select({ language: works.language, n: count() })
    .from(works)
    .where(inArray(works.id, scope === "all" ? tagged : tagged.where(inArray(libraryWorks.libraryId, scope))))
    .groupBy(works.language)
    .all();

  const result: Record<string, number> = {};
  for (const r of rows) {
    result[r.language ?? "unknown"] = r.n;
  }
  return result;
}

// ── Count works in a library ─────────────────────────────────

export function getLibraryWorkCount(libraryId: string): number {
  return db.select({ n: count() }).from(libraryWorks).where(eq(libraryWorks.libraryId, libraryId)).get()?.n ?? 0;
}

/** Distinct works a scope reads (a paper tagged twice counts once). */
export function getWorkCountForLibraries(scope: LibraryScope): number {
  if (scope !== "all" && scope.length === 0) return 0;
  return (
    db
      .select({ n: countDistinct(libraryWorks.workId) })
      .from(libraryWorks)
      .where(scope === "all" ? undefined : inArray(libraryWorks.libraryId, scope))
      .get()?.n ?? 0
  );
}

// ── Source breakdown (for stats) ─────────────────────────────

export function getPaperSourceBreakdown(libraryId: string | null): Array<{ mode: string | null; count: number }> {
  return db
    .select({ mode: works.sourceMode, count: count() })
    .from(works)
    .where(libraryFilter(libraryId))
    .groupBy(works.sourceMode)
    .all();
}

// ── Paper count per library (for library list) ──────────────

export function getPaperCountByLibrary(): Map<string, number> {
  const rows = db
    .select({ libraryId: libraryWorks.libraryId, count: count() })
    .from(libraryWorks)
    .groupBy(libraryWorks.libraryId)
    .all();
  return new Map(rows.map((r) => [r.libraryId, r.count]));
}
