import { z } from "zod";
import { db } from "@/DB/Client";
import { works, evidenceObjects, retrievalViews, journalQualityCache, libraryWorks } from "@/DB/Schema";
import { eq, and, inArray, asc, count, sql, or, isNull, countDistinct, gte, lte, exists } from "drizzle-orm";
import {
  type PaperMetadata,
  type PaperSummary,
  type CorpusOverview,
  type FullTextReadRow,
  type LibraryScope,
  UNTITLED_TITLE,
} from "@/Types/Library";
import { normalizeMetadataAuthors, normalizeMetadataString } from "@/Lib/Paper/WorkIdentity";
import { searchFoldedText, journalQualityKey, journalGroupKey } from "@/Lib/Paper/MetadataText";
import { paperMatchScore, searchTerms } from "@/Lib/Paper/PaperMatch";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { storedPdfExists } from "@/Services/Ingestion/ContentStore";
import { log } from "@/Lib/Logger";
import type { PaperSortBy, PaperSortDir } from "@/Types/Api";

/** Subquery: work IDs belonging to a library */
function worksInLibrary(libraryId: string) {
  return db.select({ workId: libraryWorks.workId }).from(libraryWorks).where(eq(libraryWorks.libraryId, libraryId));
}

/** Membership filter for one library or several, or none at all when the caller spans every library. */
function libraryFilter(libraryId: string | string[] | null) {
  if (libraryId == null) return undefined;
  if (!Array.isArray(libraryId)) return inArray(works.id, worksInLibrary(libraryId));
  // Several libraries: probe the row's own tags instead of collecting every work they hold.
  const tags = and(eq(libraryWorks.workId, works.id), inArray(libraryWorks.libraryId, libraryId));
  return exists(db.select({ workId: libraryWorks.workId }).from(libraryWorks).where(tags));
}

/** Library ids per work, for a page of papers shown across libraries. */
function libraryIdsByWork(workIds: string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const BATCH = 900;
  for (let i = 0; i < workIds.length; i += BATCH) {
    const rows = db
      .select({ workId: libraryWorks.workId, libraryId: libraryWorks.libraryId })
      .from(libraryWorks)
      .where(inArray(libraryWorks.workId, workIds.slice(i, i + BATCH)))
      .all();
    for (const row of rows) {
      const list = result.get(row.workId) ?? [];
      list.push(row.libraryId);
      result.set(row.workId, list);
    }
  }
  return result;
}

// ── Shared column selection + row→PaperMetadata mapper ──────

const summaryColumns = {
  id: works.id,
  title: works.title,
  journal: works.journal,
  year: works.year,
  doi: works.doi,
  pmid: works.pmid,
  impactFactor: works.impactFactor,
  sciQuartile: works.sciQuartile,
  citationCount: works.citationCount,
  authors: works.authors,
  embeddingStatus: works.embeddingStatus,
  isRetracted: works.isRetracted,
  paperType: works.paperType,
  fulltextSource: works.fulltextSource,
  fileLocation: works.fileLocation,
  volume: works.volume,
  issue: works.issue,
  pages: works.pages,
} as const;
const paperColumns = { ...summaryColumns, abstract: works.abstract } as const;

type WorkRow = typeof works.$inferSelect;
type SummaryRow = Pick<WorkRow, keyof typeof summaryColumns>;
type PaperRow = Pick<WorkRow, keyof typeof paperColumns>;

type JournalQuality = { impactFactor: number | null; sciQuartile: string | null };

/** Journal quality by lowercased, trimmed journal name. */
function journalQualityByName(journals: Array<string | null>): Map<string, JournalQuality> {
  const names = [
    ...new Set(
      journals
        .map((j) => (j != null ? journalQualityKey(j) : null))
        .filter((j): j is string => j != null && j.length > 0),
    ),
  ];
  const result = new Map<string, JournalQuality>();
  const BATCH = 900;
  for (let i = 0; i < names.length; i += BATCH) {
    const rows = db
      .select({
        journalName: journalQualityCache.journalName,
        impactFactor: journalQualityCache.impactFactor,
        sciQuartile: journalQualityCache.sciQuartile,
      })
      .from(journalQualityCache)
      .where(inArray(journalQualityCache.journalName, names.slice(i, i + BATCH)))
      .all();
    for (const r of rows) result.set(r.journalName, r);
  }
  return result;
}

// Built once: constructing it per row cost ~35 ms for 2.3k papers.
const authorListSchema = z.array(z.string()).catch([]);

function parseAuthors(w: Pick<SummaryRow, "id" | "authors">): string[] {
  if (w.authors == null) return [];
  try {
    return normalizeMetadataAuthors(authorListSchema.parse(JSON.parse(w.authors)));
  } catch (err) {
    log.warn({ module: "Library" }, `Malformed authors JSON on ${w.id}: ${(err as Error).message}`);
    return [];
  }
}

function hasFullText(w: Pick<SummaryRow, "fulltextSource" | "embeddingStatus">): boolean {
  return w.fulltextSource === "abstract_only"
    ? false
    : ["html_api", "pdf_ocr", "cross_library"].includes(w.fulltextSource ?? "") || w.embeddingStatus === "ready";
}

function mapRowToPaperSummary(w: SummaryRow, jq?: JournalQuality): PaperSummary {
  return {
    paperId: w.id,
    title: w.title ?? UNTITLED_TITLE,
    authors: parseAuthors(w),
    journal: normalizeMetadataString(w.journal) ?? "",
    year: w.year ?? 0,
    doi: w.doi ?? null,
    pmid: w.pmid ?? null,
    impactFactor: w.impactFactor ?? jq?.impactFactor ?? null,
    quartile: w.sciQuartile ?? jq?.sciQuartile ?? null,
    citationCount: w.citationCount ?? null,
    fullTextAvailable: hasFullText(w),
    fulltextSource: w.fulltextSource ?? null,
    hasLocalPdf: storedPdfExists(w.fileLocation),
    isRetracted: w.isRetracted === 1,
    paperType: w.paperType ?? null,
    volume: w.volume ?? null,
    issue: w.issue ?? null,
    pages: w.pages ?? null,
  };
}

/** The summary with the abstract cleaned (~30 µs a paper), in the field order PaperMetadata always had. */
function mapRowToPaperMetadata(w: PaperRow, jq?: JournalQuality): PaperMetadata {
  const { paperId, title, authors, journal, year, doi, pmid, impactFactor, quartile, citationCount, ...rest } =
    mapRowToPaperSummary(w, jq);
  const head = { paperId, title, authors, journal, year, doi, pmid, impactFactor, quartile, citationCount };
  return { ...head, abstract: cleanAbstractText(w.abstract), ...rest };
}

// ── Single paper metadata ───────────────────────────────────

export function getPaperMetadata(paperId: string, libraryId: string | string[] | null): PaperMetadata | null {
  const addedAt =
    typeof libraryId === "string"
      ? sql<string | null>`(select ${libraryWorks.addedAt} from ${libraryWorks}
          where ${libraryWorks.workId} = ${works.id} and ${libraryWorks.libraryId} = ${libraryId})`
      : works.createdAt;
  const work = db
    .select({ ...paperColumns, addedAt })
    .from(works)
    .where(and(eq(works.id, paperId), libraryFilter(libraryId)))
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
          .where(eq(journalQualityCache.journalName, journalQualityKey(work.journal)))
          .get()
      : undefined;

  return { ...mapRowToPaperMetadata(work, jq), addedAt: work.addedAt };
}

/** Canonical external identifiers used to verify that an Evaluator resolved the exact source. */
export function getPaperExternalIds(
  paperId: string,
  libraryId: string,
): { doi: string | null; pmid: string | null } | null {
  return (
    db
      .select({ doi: works.doi, pmid: works.pmid })
      .from(works)
      .where(and(eq(works.id, paperId), inArray(works.id, worksInLibrary(libraryId))))
      .get() ?? null
  );
}

export function getPaperFileResource(
  paperId: string,
  libraryId: string | null,
): { paperId: string; fileLocation: string; fulltextSource: string | null; pdfUrl: string | null } | null {
  const work = db
    .select({
      paperId: works.id,
      fileLocation: works.fileLocation,
      fulltextSource: works.fulltextSource,
      pdfUrl: works.pdfUrl,
    })
    .from(works)
    .where(and(eq(works.id, paperId), libraryFilter(libraryId)))
    .get();
  return work ?? null;
}

// ── Batch paper metadata (single query, no library filter — papers are global) ──

export function batchGetPaperMetadata(paperIds: string[]): Map<string, PaperMetadata> {
  const read = (ids: string[]) => db.select(paperColumns).from(works).where(inArray(works.id, ids)).all();
  return batchMap(paperIds, read, mapRowToPaperMetadata);
}

/** Cleaned abstracts by paper id; a paper without one is absent. For the study context DR search results carry. */
export function batchGetAbstracts(paperIds: string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (let i = 0; i < paperIds.length; i += 900) {
    const ids = paperIds.slice(i, i + 900);
    const rows = db.select({ id: works.id, abstract: works.abstract }).from(works).where(inArray(works.id, ids)).all();
    for (const row of rows) {
      const text = cleanAbstractText(row.abstract)?.trim() ?? "";
      if (text.length > 0) result.set(row.id, text);
    }
  }
  return result;
}

/** Batch metadata without abstracts, neither read nor cleaned: for citation lines and badges. */
export function batchGetPaperSummaries(paperIds: string[]): Map<string, PaperSummary> {
  const read = (ids: string[]) => db.select(summaryColumns).from(works).where(inArray(works.id, ids)).all();
  return batchMap(paperIds, read, mapRowToPaperSummary);
}

function batchMap<R extends SummaryRow, T>(
  paperIds: string[],
  read: (ids: string[]) => R[],
  map: (row: R, jq?: JournalQuality) => T,
): Map<string, T> {
  const result = new Map<string, T>();
  for (let i = 0; i < paperIds.length; i += 900) {
    const rows = read(paperIds.slice(i, i + 900));
    const jqMap = journalQualityByName(rows.map((w) => w.journal));
    for (const w of rows) {
      if (result.has(w.id)) continue;
      result.set(w.id, map(w, w.journal != null ? jqMap.get(journalQualityKey(w.journal)) : undefined));
    }
  }
  return result;
}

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

// ── Remove paper from library ───────────────────────────────

/** The libraries a paper is in. A paper in none is deleted, with its files, at the next start (WorkMaintenance). */
export function getPaperLibraryIds(paperId: string): string[] {
  return libraryIdsByWork([paperId]).get(paperId) ?? [];
}

export function removePaperFromLibrary(paperId: string, libraryId: string): void {
  db.delete(libraryWorks)
    .where(and(eq(libraryWorks.workId, paperId), eq(libraryWorks.libraryId, libraryId)))
    .run();
}

// ── Full text read (page-ordered chunks) ────────────────────

const paperReadingOrder = [asc(retrievalViews.workId), asc(evidenceObjects.pageNum), asc(retrievalViews.id)];
const readingChunkIndex = sql<number>`row_number() over (
  partition by ${retrievalViews.workId} order by ${sql.join(paperReadingOrder, sql`, `)}
) - 1`;

/** Resolve search views against exactly the same per-paper order used by readPaperChunks.
 * Ordinals span every view of each paper; content is read only for the requested views. */
export function batchGetReadingLocations(
  views: { viewId: string; workId: string }[],
  signal?: AbortSignal,
): Map<string, Pick<FullTextReadRow, "objectId" | "workId" | "content" | "chunkIndex">> {
  signal?.throwIfAborted();
  const locations = new Map<string, Pick<FullTextReadRow, "objectId" | "workId" | "content" | "chunkIndex">>();
  const viewIdsByWork = new Map<string, Set<string>>();
  for (const view of views)
    viewIdsByWork.set(view.workId, (viewIdsByWork.get(view.workId) ?? new Set()).add(view.viewId));
  const workIds = [...viewIdsByWork.keys()];
  for (let i = 0; i < workIds.length; i += 400) {
    signal?.throwIfAborted();
    const batch = workIds.slice(i, i + 400);
    const ordinals = db
      .select({ id: retrievalViews.id, chunkIndex: readingChunkIndex.as("chunk_index") })
      .from(retrievalViews)
      .innerJoin(evidenceObjects, eq(evidenceObjects.id, retrievalViews.objectId))
      .innerJoin(works, eq(works.id, retrievalViews.workId))
      .where(inArray(retrievalViews.workId, batch))
      .as("ordinals");
    const rows = db
      .select({
        id: retrievalViews.id,
        objectId: retrievalViews.objectId,
        workId: retrievalViews.workId,
        content: retrievalViews.content,
        chunkIndex: ordinals.chunkIndex,
      })
      .from(ordinals)
      .innerJoin(retrievalViews, eq(retrievalViews.id, ordinals.id))
      .where(
        inArray(
          ordinals.id,
          batch.flatMap((workId) => [...(viewIdsByWork.get(workId) ?? [])]),
        ),
      )
      .all();
    for (const row of rows) locations.set(row.id, row);
  }
  signal?.throwIfAborted();
  return locations;
}

export function readPaperChunks(
  paperIds: string[],
  topK: number,
  /** Dense 0-based per-paper ordinal bounds (NOT pageNum). Inclusive. */
  startChunk?: number,
  endChunk?: number,
  /** When provided, only return chunks for papers belonging to this library */
  libraryId?: string,
): FullTextReadRow[] {
  // Ordinals span every view of a paper (page numbers can be missing, repeated or non-contiguous), but
  // only the views in range are read: a 1,158-chunk paper's text is ~1 MB, a page of it 20 views.
  const ordinals = db
    .select({ id: retrievalViews.id, workId: retrievalViews.workId, chunkIndex: readingChunkIndex.as("chunk_index") })
    .from(retrievalViews)
    .innerJoin(evidenceObjects, eq(evidenceObjects.id, retrievalViews.objectId))
    .innerJoin(works, eq(works.id, retrievalViews.workId))
    .where(
      and(
        inArray(retrievalViews.workId, paperIds),
        libraryId != null ? inArray(retrievalViews.workId, worksInLibrary(libraryId)) : undefined,
      ),
    )
    .as("ordinals");
  return db
    .select({
      id: retrievalViews.id,
      objectId: retrievalViews.objectId,
      workId: retrievalViews.workId,
      content: retrievalViews.content,
      objectType: retrievalViews.objectType,
      chunkIndex: ordinals.chunkIndex,
      pageNum: evidenceObjects.pageNum,
      workTitle: works.title,
      workJournal: works.journal,
      workYear: works.year,
      workDoi: works.doi,
      fulltextSource: works.fulltextSource,
    })
    .from(ordinals)
    .innerJoin(retrievalViews, eq(retrievalViews.id, ordinals.id))
    .innerJoin(evidenceObjects, eq(evidenceObjects.id, retrievalViews.objectId))
    .innerJoin(works, eq(works.id, retrievalViews.workId))
    .where(
      and(
        startChunk != null ? gte(ordinals.chunkIndex, startChunk) : undefined,
        endChunk != null ? lte(ordinals.chunkIndex, endChunk) : undefined,
      ),
    )
    .orderBy(asc(ordinals.workId), asc(ordinals.chunkIndex))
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

export interface ListLibraryPapersPageOptions {
  q?: string;
  fullText?: boolean;
  sortBy?: PaperSortBy;
  sortDir?: PaperSortDir;
  limit: number;
  offset: number;
}

export function listLibraryPapersPage(
  libraryId: string | null,
  opts: ListLibraryPapersPageOptions,
): { papers: PaperMetadata[]; total: number; limit: number; offset: number } {
  // Filter and sort on the row's own fields with the values the metadata would show, and build full
  // metadata (abstract cleaning, author normalization: ~120 ms for 2.3k papers) for the page alone.
  const addedAt =
    libraryId == null
      ? works.createdAt
      : sql<string | null>`(select ${libraryWorks.addedAt} from ${libraryWorks}
        where ${libraryWorks.workId} = ${works.id} and ${libraryWorks.libraryId} = ${libraryId})`;
  let rows = db
    .select({ ...paperColumns, addedAt })
    .from(works)
    .where(libraryFilter(libraryId))
    .all();
  // Every word of the query must appear (in any order): "greene sodium" finds Greene's SGLT2 paper.
  const terms = searchTerms(opts.q);
  if (terms.length > 0) {
    rows = rows.filter((w) => {
      const journal = normalizeMetadataString(w.journal) ?? "";
      const haystack = searchFoldedText(
        [w.title ?? UNTITLED_TITLE, journal, w.doi ?? "", String(w.year ?? ""), ...parseAuthors(w)].join(" "),
      );
      return terms.every((term) => haystack.includes(term));
    });
  }
  if (opts.fullText != null) {
    rows = rows.filter((w) => hasFullText(w) === opts.fullText);
  }

  const sortBy = opts.sortBy ?? "addedAt";
  const direction = (opts.sortDir ?? "desc") === "asc" ? 1 : -1;
  const jqMap = sortBy === "impactFactor" ? journalQualityByName(rows.map((w) => w.journal)) : null;
  const sortValue = (w: PaperRow & { addedAt: string | null }): string | number | null => {
    if (sortBy === "relevance")
      return paperMatchScore(terms, { authors: parseAuthors(w), year: w.year, title: w.title ?? UNTITLED_TITLE });
    if (sortBy === "addedAt") return w.addedAt;
    if (sortBy === "title") return w.title ?? null;
    if (sortBy === "year") return w.year ?? null;
    if (sortBy === "citationCount") return w.citationCount ?? null;
    return (
      w.impactFactor ?? (w.journal != null ? jqMap?.get(journalQualityKey(w.journal))?.impactFactor : null) ?? null
    );
  };
  const keyed = rows.map((w) => ({ w, key: sortValue(w) }));
  keyed.sort((a, b) => {
    const av = a.key;
    const bv = b.key;
    // Unknown values come last either way; IDs break ties for stable pagination.
    const tie = a.w.id.localeCompare(b.w.id);
    if (av == null || bv == null) return av == null ? (bv == null ? tie : 1) : -1;
    if (typeof av === "string" || typeof bv === "string")
      return direction * String(av).localeCompare(String(bv)) || tie;
    return direction * (av - bv) || tie;
  });

  const page = keyed.slice(opts.offset, opts.offset + opts.limit).map(({ w }) => w);
  const pageJq = journalQualityByName(page.map((w) => w.journal));
  const tags = libraryIdsByWork(page.map((w) => w.id));
  return {
    papers: page.map((w) => ({
      ...mapRowToPaperMetadata(w, w.journal != null ? pageJq.get(journalQualityKey(w.journal)) : undefined),
      libraryIds: tags.get(w.id) ?? [],
      addedAt: w.addedAt,
    })),
    total: rows.length,
    limit: opts.limit,
    offset: opts.offset,
  };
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
