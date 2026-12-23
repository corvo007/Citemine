import { db } from "@/DB/Client";
import { works, libraryWorks, retrievalViews, evidenceObjects } from "@/DB/Schema";
import { eq, and, exists, notExists, or, isNull, isNotNull, ne, sql, inArray } from "drizzle-orm";
import type { IngestionMetadata, PendingEmbedding } from "@/Types/Retrieval";
import {
  computeTitleFingerprint,
  isMissingMetadataString,
  normalizeMetadataAuthors,
  normalizeMetadataString,
} from "@/Lib/Paper/WorkIdentity";
import { safeParseAuthors } from "@/Lib/Paper/StoredAuthors";

type WorkRow = typeof works.$inferSelect;

const ENRICHABLE_STRING_FIELDS = [
  "journal",
  "pmid",
  "pmcid",
  "volume",
  "issue",
  "pages",
  "paperType",
  "language",
  "publisher",
] as const;

type EnrichableStringField = (typeof ENRICHABLE_STRING_FIELDS)[number];

export type MissingWorkMetadataPatch = Partial<
  Pick<typeof works.$inferInsert, EnrichableStringField | "authors" | "year" | "titleFingerprint">
>;

function takeMissingString(current: string | null | undefined, incoming: string | undefined): string | undefined {
  if (!isMissingMetadataString(current)) return undefined;
  return normalizeMetadataString(incoming) ?? undefined;
}

/** A malformed stored list (warned when parsed) counts as missing, so a provider's authors replace it. */
function hasStoredAuthors(value: string | null | undefined): boolean {
  if (value == null || value.trim().length === 0) return false;
  return safeParseAuthors(value)?.some((author) => !isMissingMetadataString(author)) ?? false;
}

/**
 * Build a conservative metadata enrichment patch for a duplicate work.
 * Existing substantive values always win; placeholder values such as "Unknown" are treated as
 * missing so a later provider can repair them.
 */
export function buildMissingWorkMetadataPatch(
  existing: Pick<WorkRow, EnrichableStringField | "authors" | "year" | "title" | "titleFingerprint">,
  metadata: IngestionMetadata,
): MissingWorkMetadataPatch {
  const patch: MissingWorkMetadataPatch = {};

  for (const field of ENRICHABLE_STRING_FIELDS) {
    const value = takeMissingString(existing[field], metadata[field]);
    if (value != null) Object.assign(patch, { [field]: value });
  }

  const incomingAuthors = normalizeMetadataAuthors(metadata.authors);
  if (!hasStoredAuthors(existing.authors) && incomingAuthors != null && incomingAuthors.length > 0) {
    patch.authors = JSON.stringify(incomingAuthors);
    const titleFingerprint = computeTitleFingerprint(existing.title, incomingAuthors);
    if (titleFingerprint != null && titleFingerprint !== existing.titleFingerprint) {
      patch.titleFingerprint = titleFingerprint;
    }
  }

  if ((existing.year == null || existing.year <= 0) && metadata.year != null && metadata.year > 0) {
    patch.year = metadata.year;
  }

  return patch;
}

/** Fill missing metadata on an existing duplicate work without overwriting trusted values. */
export function enrichMissingWorkMetadata(workId: string, metadata: IngestionMetadata): string[] {
  return db.transaction((tx) => {
    const existing = tx.select().from(works).where(eq(works.id, workId)).get();
    if (existing == null) return [];

    const patch = buildMissingWorkMetadataPatch(existing, metadata);
    const enrichedFields = Object.keys(patch);
    if (enrichedFields.length === 0) return enrichedFields;

    tx.update(works).set(patch).where(eq(works.id, workId)).run();
    return enrichedFields;
  });
}

/**
 * DOIs are case-insensitive, and sources send them in different cases: every lookup here compares the
 * same way, so dedup and reuse agree, and idx_works_doi_nocase serves it (stored DOIs keep their case).
 */
function sameDoi(doi: string) {
  return sql`${works.doi} = ${doi} COLLATE NOCASE`;
}

export interface ExistingWorkMatch {
  id: string;
  matchedBy: "doi" | "fingerprint";
}

/** Find any stored work by DOI regardless of embedding status, fulltext source, or library membership. */
export function findWorkByDoi(doi: string | null | undefined) {
  if (doi == null || doi.length === 0) return undefined;
  return db.select().from(works).where(sameDoi(doi)).get();
}

/** Reuse indexed evidence across acquisition formats, including unlinked works. */
export function findIndexedWorkByDoi(doi: string | null | undefined) {
  if (doi == null || doi.length === 0) return undefined;
  return db
    .select()
    .from(works)
    .where(
      and(
        sameDoi(doi),
        eq(works.embeddingStatus, "ready"),
        or(isNull(works.fulltextSource), ne(works.fulltextSource, "abstract_only")),
      ),
    )
    .get();
}

/** Pre-download reuse requires indexed text, not just a matching catalogue record. */
export function findReusableFullTextByDoi(doi: string) {
  return db
    .select({ id: works.id, title: works.title, doi: works.doi, contentHash: works.contentHash })
    .from(works)
    .where(
      and(
        sameDoi(doi),
        eq(works.embeddingStatus, "ready"),
        or(isNull(works.fulltextSource), ne(works.fulltextSource, "abstract_only")),
        exists(db.select({ workId: libraryWorks.workId }).from(libraryWorks).where(eq(libraryWorks.workId, works.id))),
        exists(
          db
            .select({ id: retrievalViews.id })
            .from(retrievalViews)
            .where(
              and(
                eq(retrievalViews.workId, works.id),
                eq(retrievalViews.objectType, "text"),
                sql`length(trim(${retrievalViews.content})) > 0`,
              ),
            ),
        ),
      ),
    )
    .get();
}

/**
 * Check if a work already exists globally by DOI or title fingerprint. Works in no library are left out
 * unless `includeOrphans`: a paper removed from every library stays stored, with its views and vectors,
 * until the next start deletes it, so acquisition can take it back instead of fetching it again.
 */
export function findExistingWork(
  doi: string | null,
  fingerprint: string | null,
  opts: { includeAbstractOnly?: boolean; includeOrphans?: boolean } = {},
): ExistingWorkMatch | null {
  const includeAbstractOnly = opts.includeAbstractOnly === true;
  const hasLibrary =
    opts.includeOrphans === true
      ? undefined
      : exists(db.select().from(libraryWorks).where(eq(libraryWorks.workId, works.id)));
  const usable = includeAbstractOnly
    ? undefined
    : or(isNull(works.fulltextSource), ne(works.fulltextSource, "abstract_only"));
  if (doi != null) {
    const existing = db
      .select({ id: works.id })
      .from(works)
      .where(and(sameDoi(doi), hasLibrary, usable))
      .get();
    if (existing != null) return { id: existing.id, matchedBy: "doi" };
  }
  if (fingerprint != null) {
    const existing = db
      .select({ id: works.id })
      .from(works)
      .where(and(eq(works.titleFingerprint, fingerprint), hasLibrary, usable))
      .get();
    if (existing != null) return { id: existing.id, matchedBy: "fingerprint" };
  }
  return null;
}

/** Get file location for a work (used by dedup tagging to feed onAcquired) */
export function getWorkFileLocation(workId: string): string | null {
  const row = db.select({ fileLocation: works.fileLocation }).from(works).where(eq(works.id, workId)).get();
  return row?.fileLocation ?? null;
}

/** Get embedding status for a work (used by cleanup logic) */
export function getWorkEmbeddingStatus(workId: string): string | null {
  const row = db.select({ status: works.embeddingStatus }).from(works).where(eq(works.id, workId)).get();
  return row?.status ?? null;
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

/** A work the startup upkeep removes: its id names its vectors, its content hash its PDF and media. */
export interface RemovedWork {
  id: string;
  contentHash: string | null;
}

/** No library tags the work any more: a library was deleted, or the paper removed from its last one. */
function untagged() {
  return notExists(
    db
      .select({ one: sql`1` })
      .from(libraryWorks)
      .where(eq(libraryWorks.workId, works.id)),
  );
}

/**
 * The works no library tags: kept with their evidence and vectors until the next start, so a paper
 * added again in the same session is reused intact, and read by no search meanwhile.
 */
/** Every content hash a work holds: their files belong to the library. */
export function listHeldContentHashes(): Set<string> {
  const rows = db.select({ contentHash: works.contentHash }).from(works).where(isNotNull(works.contentHash)).all();
  return new Set(rows.flatMap((row) => (row.contentHash != null ? [row.contentHash] : [])));
}

export function listOrphanWorks(): RemovedWork[] {
  return db.select({ id: works.id, contentHash: works.contentHash }).from(works).where(untagged()).all();
}

/** Ids of the works no library tags, which a search over every library leaves out (usually none). */
export function listOrphanWorkIds(): string[] {
  return db
    .select({ id: works.id })
    .from(works)
    .where(untagged())
    .all()
    .map((row) => row.id);
}

/** The works a crashed session left "pending" (rows written, vectors not all). */
export function listStalePendingWorks(): RemovedWork[] {
  return db
    .select({ id: works.id, contentHash: works.contentHash })
    .from(works)
    .where(eq(works.embeddingStatus, "pending"))
    .all();
}

/** Delete works with their evidence (cascade); their vectors and files are the caller's to remove first. */
export function deleteWorks(ids: readonly string[]): void {
  db.transaction((tx) => {
    for (let i = 0; i < ids.length; i += 900)
      tx.delete(works)
        .where(inArray(works.id, ids.slice(i, i + 900)))
        .run();
  });
}

export type WorkEmbeddingStatus = "pending" | "ready" | "reextracting" | "not_required";

/**
 * Promote works to "ready" after every expected vector of those works has been written.
 * Only transitions "pending" or "reextracting" works, leaving "not_required" untouched and
 * silently ignoring deleted works.
 */
export function markWorksEmbedded(ids: readonly string[]): void {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  for (let i = 0; i < unique.length; i += 900) {
    db.update(works)
      .set({ embeddingStatus: "ready" })
      .where(
        and(inArray(works.id, unique.slice(i, i + 900)), inArray(works.embeddingStatus, ["pending", "reextracting"])),
      )
      .run();
  }
}

/** Update a single work's embedding status explicitly (e.g. entering/reverting "reextracting"). */
export function setWorkEmbeddingStatus(workId: string, status: WorkEmbeddingStatus): void {
  db.update(works).set({ embeddingStatus: status }).where(eq(works.id, workId)).run();
}

/** Works left in "reextracting" after an interrupted re-extraction; startup repairs rather than deletes them. */
export function listReextractingWorkIds(): string[] {
  return db
    .select({ id: works.id })
    .from(works)
    .where(eq(works.embeddingStatus, "reextracting"))
    .all()
    .map((row) => row.id);
}

/** Text view types that always expect vectors (visual_embedding depends on provider multimodal support & skipImages). */
export const TEXT_EMBEDDABLE_VIEW_TYPES = ["lexical_text", "caption_text", "keywords"] as const;

/** Ids of works whose vectors should be complete ("ready" or interrupted "reextracting"). */
export function listIndexedWorkIds(): string[] {
  return db
    .select({ id: works.id })
    .from(works)
    .where(inArray(works.embeddingStatus, ["ready", "reextracting"]))
    .all()
    .map((row) => row.id);
}

export interface RetrievalViewRef {
  viewId: string;
  workId: string;
}

/**
 * List text retrieval view ids for a batch of work ids (uses idx_rv_work_page, no temp B-tree sort).
 * Callers batch work ids (e.g. 200 per chunk) and yield between chunks so the event loop stays responsive.
 */
export function listTextViewsForWorks(workIds: readonly string[]): RetrievalViewRef[] {
  if (workIds.length === 0) return [];
  return db
    .select({
      viewId: retrievalViews.id,
      workId: retrievalViews.workId,
    })
    .from(retrievalViews)
    .where(
      and(
        inArray(retrievalViews.workId, [...workIds]),
        inArray(retrievalViews.viewType, [...TEXT_EMBEDDABLE_VIEW_TYPES]),
      ),
    )
    .all();
}

/** Load full PendingEmbedding payloads for a list of view ids (shared by ReindexPipeline retry and startup repair). */
export function fetchPendingEmbeddingsByViewIds(viewIds: readonly string[]): PendingEmbedding[] {
  if (viewIds.length === 0) return [];
  const results: PendingEmbedding[] = [];
  for (let i = 0; i < viewIds.length; i += 900) {
    const batch = viewIds.slice(i, i + 900);
    const rows = db
      .select({
        viewId: retrievalViews.id,
        objectId: retrievalViews.objectId,
        workId: retrievalViews.workId,
        sourceMode: works.sourceMode,
        text: retrievalViews.content,
        viewType: retrievalViews.viewType,
        objectType: retrievalViews.objectType,
        pageNum: retrievalViews.pageNum,
        caption: evidenceObjects.caption,
        metadata: retrievalViews.metadata,
      })
      .from(retrievalViews)
      .innerJoin(works, eq(retrievalViews.workId, works.id))
      .innerJoin(evidenceObjects, eq(retrievalViews.objectId, evidenceObjects.id))
      .where(inArray(retrievalViews.id, batch))
      .all();
    for (const r of rows) {
      results.push({
        viewId: r.viewId,
        objectId: r.objectId,
        workId: r.workId,
        sourceMode: r.sourceMode,
        text: r.text,
        viewType: r.viewType,
        objectType: r.objectType ?? "text",
        pageNum: r.pageNum ?? 1,
        caption: r.caption ?? "",
        metadata: r.metadata,
      });
    }
  }
  return results;
}
