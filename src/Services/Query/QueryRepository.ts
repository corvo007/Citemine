import { db } from "@/DB/Client";
import { queries, contexts, evidenceObjects, media, works, queryGroupMembers } from "@/DB/Schema";
import { safeParseAuthors } from "@/Lib/Paper/StoredAuthors";
import { timingsSchema, jsonArraySchema, queryFiltersSchema } from "@/Types/Query";
import type { LiteraturePreference, QueryFilters, QueryListParams } from "@/Types/Query";
import { extractionIssueSchema } from "@/Types/Retrieval";
import {
  evidenceConceptsSchema,
  evidenceRationaleNoticeSchema,
  evidenceRationaleSchema,
  questionAspectsSchema,
  type EvidenceConcepts,
  type EvidenceRationale,
  type EvidenceRationaleNotice,
} from "@/Types/EvidenceRationale";
import { and, eq, desc, asc, getTableColumns, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { log } from "@/Lib/Logger";
import { storedPdfUrl } from "@/Lib/Acquisition/StoredPdfUrl";
import { batchGetPaperSummaries } from "@/Services/Library/PaperRepository";
import { paperMentionsSchema, type PaperMention } from "@/Types/Library";
import { lastStretchSeconds } from "@/Services/Query/DeepResearch/DrEventRepository";
import { discourseMasksOfContexts } from "@/Services/Discourse/DiscourseRepository";
import { enclosingSectionKinds } from "@/Services/Library/SectionKinds";

/** Update query status (e.g. queued → searching, searching → answering). */
export function updateQueryStatus(queryId: string, status: string): void {
  db.update(queries).set({ status }).where(eq(queries.id, queryId)).run();
}

/** Name a run (the title generated from its question). */
export function setQueryTitle(queryId: string, title: string): void {
  db.update(queries).set({ title }).where(eq(queries.id, queryId)).run();
}

/** A list-only search's retrieval concepts, what each passage is checked against without a model. */
export function setQueryConcepts(queryId: string, concepts: EvidenceConcepts): void {
  db.update(queries)
    .set({ concepts: JSON.stringify(concepts) })
    .where(eq(queries.id, queryId))
    .run();
}

/** A list-only search's question aspects, the labels its passages' rationales name. */
export function setQueryAspects(queryId: string, aspects: string[]): void {
  db.update(queries)
    .set({ aspects: JSON.stringify(aspects) })
    .where(eq(queries.id, queryId))
    .run();
}

/** Why a list-only search's passages are not (all) explained, kept so a reopened run shows it too. */
export function setQueryRationaleNotice(queryId: string, notice: EvidenceRationaleNotice): void {
  db.update(queries)
    .set({ rationaleNotice: JSON.stringify(notice) })
    .where(eq(queries.id, queryId))
    .run();
}

/**
 * The first `limit` passages of a run, in rank order, with what explaining them needs. A table is read
 * from its evidence object, one row per line: views projected before 10-20 hold the whole table on one
 * line, and a quote in a table is widened to its row and header line by line. The model reads, and the
 * quote is checked and widened in, this same text.
 */
export function listPassagesToExplain(
  queryId: string,
  limit: number,
  options: { onlyReadByAnswer?: boolean; onlyUnread?: boolean; onlyUnexplained?: boolean } = {},
) {
  const filters = [eq(contexts.queryId, queryId)];
  if (options.onlyReadByAnswer === true) filters.push(eq(contexts.readByAnswer, true));
  if (options.onlyUnread === true) filters.push(eq(contexts.readByAnswer, false));
  if (options.onlyUnexplained === true) filters.push(isNull(contexts.rationale));
  return db
    .select({
      contextId: contexts.id,
      title: contexts.docTitle,
      section: contexts.section,
      objectType: contexts.objectType,
      sourceText: contexts.sourceText,
      summary: contexts.summary,
      abstract: works.abstract,
      table: sql<string | null>`CASE WHEN ${contexts.objectType} = 'table' AND json_valid(${evidenceObjects.rawPayload})
        AND json_type(${evidenceObjects.rawPayload}, '$.content') = 'text'
        THEN NULLIF(json_extract(${evidenceObjects.rawPayload}, '$.content'), '') END`,
    })
    .from(contexts)
    .leftJoin(evidenceObjects, and(eq(evidenceObjects.id, contexts.id), eq(evidenceObjects.workId, contexts.workId)))
    .leftJoin(works, eq(works.id, contexts.workId))
    .where(and(...filters))
    .orderBy(asc(contexts.rank))
    .limit(limit)
    .all()
    .map((row) => ({
      contextId: row.contextId,
      title: row.title,
      section: row.section,
      objectType: row.objectType,
      text: row.table ?? row.sourceText ?? row.summary,
      abstract: row.abstract,
    }));
}

/** Save the rationales of one batch of a run's passages. */
export function saveEvidenceRationales(
  queryId: string,
  items: ReadonlyArray<{ contextId: string; rationale: EvidenceRationale }>,
): void {
  db.transaction((tx) => {
    for (const item of items) {
      tx.update(contexts)
        .set({ rationale: JSON.stringify(item.rationale) })
        .where(and(eq(contexts.queryId, queryId), eq(contexts.id, item.contextId)))
        .run();
    }
  });
}

/** Set the acquisition library for a run that retrieves across every library. */
export function attachQueryLibrary(queryId: string, libraryId: string): string | null {
  db.update(queries).set({ libraryId, libraryScope: "all" }).where(eq(queries.id, queryId)).run();
  return db.select({ title: queries.title }).from(queries).where(eq(queries.id, queryId)).get()?.title ?? null;
}

/** Persist the final answer and, for DR, its typed report-reference snapshots. */
export function updateQueryAnswer(queryId: string, answer: string, references?: unknown[]): void {
  db.update(queries)
    .set({ answer, references: references != null ? JSON.stringify(references) : undefined })
    .where(eq(queries.id, queryId))
    .run();
}

/**
 * One Deep Research run's stored report references, with the records' raw payloads: what follow-ups
 * and resume tooling restore the report's records from.
 */
export function getDrReportSource(queryId: string): {
  id: string;
  question: string;
  libraryId: string | null;
  references: unknown[];
} | null {
  const row = db
    .select({
      id: queries.id,
      question: queries.question,
      libraryId: queries.libraryId,
      references: queries.references,
    })
    .from(queries)
    .where(eq(queries.id, queryId))
    .get();

  if (row === undefined) return null;

  return {
    id: row.id,
    question: row.question,
    libraryId: row.libraryId,
    references: row.references !== null ? jsonArraySchema.parse(JSON.parse(row.references)) : [],
  };
}

/** Mark query as done with timing data and candidate trace. */
export function finalizeQuery(
  queryId: string,
  opts: {
    status: string;
    timings: Record<string, number>;
    candidateTrace?: Array<{ objectId: string; strategy: string; rrfScore: number; rerankScore: number }>;
    errorMessage?: string;
  },
): void {
  const totalMs = opts.timings["total"] ?? 0;
  db.update(queries)
    .set({
      status: opts.status,
      timings: JSON.stringify(opts.timings),
      duration: totalMs / 1000,
      candidateTrace: opts.candidateTrace != null ? JSON.stringify(opts.candidateTrace) : undefined,
      completedAt: new Date().toISOString(),
      errorMessage: opts.errorMessage ?? null,
      errorCode: opts.errorMessage != null ? undefined : null,
    })
    .where(eq(queries.id, queryId))
    .run();
}

/** Mark a Deep Research run done (its report is already saved) with its estimated LLM cost in USD. */
export function completeDrQuery(queryId: string, cost: number | null): void {
  db.update(queries)
    .set({ status: "done", cost, errorMessage: null, errorCode: null, completedAt: new Date().toISOString() })
    .where(eq(queries.id, queryId))
    .run();
}

/** Add one stretch of a run's work to its duration (seconds): a failed run and its resume add up. */
export function addQueryDuration(queryId: string, seconds: number): void {
  db.update(queries)
    .set({ duration: sql`coalesce(${queries.duration}, 0) + ${seconds}` })
    .where(eq(queries.id, queryId))
    .run();
}

/** Handle abort: mark query as cancelled. */
export function finalizeQueryAbort(queryId: string): void {
  db.update(queries)
    .set({ status: "cancelled", completedAt: new Date().toISOString() })
    .where(eq(queries.id, queryId))
    .run();
}

/** Mark query as errored with a message and, for an ApiError, its code (see queries.errorCode). */
export function setQueryError(queryId: string, message: string, code: string | null): void {
  db.update(queries)
    .set({ status: "error", errorMessage: message, errorCode: code, completedAt: new Date().toISOString() })
    .where(eq(queries.id, queryId))
    .run();
}

/** Clear a failed run's error before it resumes, so a finished resume is not shown as failed. */
export function clearQueryError(queryId: string): void {
  db.update(queries)
    .set({ errorMessage: null, errorCode: null, completedAt: null })
    .where(eq(queries.id, queryId))
    .run();
}

/**
 * Empty a quick search's results so it can run again in place: evidence, media and answer. What the
 * request asked for (question, mode, scope, filters, answer instructions) stays for the rerun.
 */
export function clearQueryResults(queryId: string): void {
  db.transaction((tx) => {
    tx.delete(media).where(eq(media.queryId, queryId)).run();
    tx.delete(contexts).where(eq(contexts.queryId, queryId)).run();
    tx.update(queries)
      .set({
        status: "queued",
        answer: null,
        rawAnswer: null,
        concepts: null,
        aspects: null,
        rationaleNotice: null,
        cost: null,
        duration: null,
        timings: null,
        candidateTrace: null,
        completedAt: null,
        errorMessage: null,
        errorCode: null,
      })
      .where(eq(queries.id, queryId))
      .run();
  });
}

/** Insert a new query row (status = "queued"). */
export function insertQuery(
  queryId: string,
  question: string,
  searchMode: string,
  libraryId: string | null,
  libraryScope: "library" | "all",
  listOnly: boolean,
  mentions: PaperMention[],
  preference: LiteraturePreference,
  /** The request's own filters and answer instructions, stored whole so a rerun applies them again. */
  asked: { filters?: QueryFilters; customPrompt?: string } = {},
): void {
  db.insert(queries)
    .values({
      id: queryId,
      question,
      searchMode,
      libraryId,
      libraryScope,
      listOnly,
      preference,
      mentions: JSON.stringify(mentions),
      filters: asked.filters != null ? JSON.stringify(asked.filters) : null,
      customPrompt: asked.customPrompt ?? null,
      status: "queued",
    })
    .run();
}

/** A run's stored request filters, read as the request schema reads them. */
function parseStoredFilters(filters: string | null): QueryFilters | undefined {
  return filters != null ? queryFiltersSchema.parse(JSON.parse(filters)) : undefined;
}

/** A run's own fields, without its evidence or report references: for checking, replaying or restarting it. */
export function getQueryStatus(queryId: string) {
  const row = db
    .select({
      question: queries.question,
      title: queries.title,
      status: queries.status,
      answer: queries.answer,
      searchMode: queries.searchMode,
      libraryId: queries.libraryId,
      libraryScope: queries.libraryScope,
      listOnly: queries.listOnly,
      preference: queries.preference,
      mentions: queries.mentions,
      filters: queries.filters,
      customPrompt: queries.customPrompt,
      errorMessage: queries.errorMessage,
      errorCode: queries.errorCode,
    })
    .from(queries)
    .where(eq(queries.id, queryId))
    .get();
  return row != null
    ? {
        ...row,
        mentions: paperMentionsSchema.parse(JSON.parse(row.mentions)),
        filters: parseStoredFilters(row.filters),
        customPrompt: row.customPrompt ?? undefined,
      }
    : null;
}

/** How a run ended as stored: its status, error code and Deep Research cost. */
export function getQueryOutcome(
  queryId: string,
): { status: string; errorCode: string | null; cost: number | null } | null {
  return (
    db
      .select({ status: queries.status, errorCode: queries.errorCode, cost: queries.cost })
      .from(queries)
      .where(eq(queries.id, queryId))
      .get() ?? null
  );
}

/** How many passages a run lists (its numbered evidence). */
export function countRankedContexts(queryId: string): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(contexts)
    .where(and(eq(contexts.queryId, queryId), sql`${contexts.rank} is not null`))
    .get();
  return row?.n ?? 0;
}

// ── Orphan query cleanup ────────────────────────────────────

const ACTIVE_STATUSES = ["queued", "searching", "answering"];

/** Staleness thresholds by searchMode (minutes). */
const STALE_THRESHOLDS: Record<string, number> = {
  deep_research: 180, // DR takes 60-90 min typically, 120+ with Round 2 补充
  online: 10, // online search + ingest + answer
  hybrid: 10,
  local: 3, // local retrieval + answer
};
const DEFAULT_STALE_MINUTES = 10;

/**
 * Mark all active queries as cancelled. Called once at startup —
 * any query still in queued/searching/answering after a restart is orphaned.
 * A Deep Research run's cut-off stretch still counts in its duration, as a cancelled one's does:
 * the process that ran it stopped (or was killed) before it could add it.
 */
export function cleanupOrphanQueriesOnStartup(): number {
  const orphanedResearch = db
    .select({ id: queries.id })
    .from(queries)
    .where(and(inArray(queries.status, ACTIVE_STATUSES), eq(queries.searchMode, "deep_research")))
    .all();
  for (const { id } of orphanedResearch) addQueryDuration(id, lastStretchSeconds(id));
  const result = db
    .update(queries)
    .set({
      status: "cancelled",
      errorMessage: "Server restarted",
      errorCode: null,
      completedAt: new Date().toISOString(),
    })
    .where(inArray(queries.status, ACTIVE_STATUSES))
    .run();
  return result.changes;
}

/**
 * Mark stale active queries as cancelled. Called periodically —
 * catches queries orphaned by server bugs or hung operations.
 *
 * IMPORTANT: Skips queries that have a running task in the TaskRegistry.
 * Since tasks now survive SSE disconnects, "active in DB" is normal
 * for a running query. Only mark as orphaned if the task is NOT running.
 */
export function cleanupStaleQueries(runningTaskIds: Set<string>): number {
  const now = Date.now();
  let cleaned = 0;

  const active = db
    .select({
      id: queries.id,
      searchMode: queries.searchMode,
      createdAt: queries.createdAt,
    })
    .from(queries)
    .where(inArray(queries.status, ACTIVE_STATUSES))
    .all();

  for (const q of active) {
    // Skip queries that still have an active in-memory task
    if (runningTaskIds.has(q.id)) continue;

    const thresholdMin = STALE_THRESHOLDS[q.searchMode] ?? DEFAULT_STALE_MINUTES;
    const createdMs = q.createdAt != null ? new Date(q.createdAt + "Z").getTime() : 0;
    const ageMin = (now - createdMs) / 60_000;

    if (ageMin > thresholdMin) {
      db.update(queries)
        .set({
          status: "cancelled",
          errorMessage: `Orphan cleanup: stale for ${Math.round(ageMin)} min (threshold: ${thresholdMin} min)`,
          errorCode: null,
          completedAt: new Date().toISOString(),
        })
        .where(eq(queries.id, q.id))
        .run();
      log.warn(
        { module: "OrphanCleanup" },
        `Cancelled stale query ${q.id} (${q.searchMode}, ${Math.round(ageMin)} min old)`,
      );
      cleaned++;
    }
  }

  return cleaned;
}

/** One page of the run history (of one library, or all), newest first. */
export function listQueries({
  libraryId,
  limit,
  offset,
  search,
  groupId,
  kind,
  beforeId,
  beforeCreatedAt,
}: QueryListParams) {
  const text = search?.trim() ?? "";
  // Trigrams index literal substrings (Chinese included). One or two characters cannot form a
  // trigram; SQLite checks those directly, still projecting/paging only the small history rows.
  const match =
    text.length === 0
      ? undefined
      : [...text].length >= 3
        ? sql`queries.rowid IN (SELECT rowid FROM query_history_fts WHERE query_history_fts MATCH ${'"' + text.replaceAll('"', '""') + '"'})`
        : sql`(instr(lower(coalesce(${queries.title}, '')), lower(${text})) > 0
      OR instr(lower(${queries.question}), lower(${text})) > 0
      OR instr(lower(coalesce(${queries.answer}, '')), lower(${text})) > 0)`;
  const q = db
    .select({
      id: queries.id,
      question: queries.question,
      title: queries.title,
      groupId: queryGroupMembers.groupId,
      searchMode: queries.searchMode,
      libraryId: queries.libraryId,
      libraryScope: queries.libraryScope,
      status: queries.status,
      createdAt: queries.createdAt,
      completedAt: queries.completedAt,
      duration: queries.duration,
    })
    .from(queries)
    .leftJoin(queryGroupMembers, eq(queryGroupMembers.queryId, queries.id));
  return (
    q
      .where(
        and(
          libraryId != null ? eq(queries.libraryId, libraryId) : undefined,
          groupId === "ungrouped"
            ? isNull(queryGroupMembers.queryId)
            : groupId != null
              ? eq(queryGroupMembers.groupId, groupId)
              : undefined,
          kind === "deep_research"
            ? eq(queries.searchMode, "deep_research")
            : kind === "quick"
              ? ne(queries.searchMode, "deep_research")
              : undefined,
          match,
          beforeId != null && beforeCreatedAt != null
            ? beforeCreatedAt === ""
              ? and(or(isNull(queries.createdAt), eq(queries.createdAt, "")), lt(queries.id, beforeId))
              : or(
                  lt(queries.createdAt, beforeCreatedAt),
                  and(eq(queries.createdAt, beforeCreatedAt), lt(queries.id, beforeId)),
                  isNull(queries.createdAt),
                )
            : undefined,
        ),
      )
      // Runs created in the same second keep one order, so pages neither repeat nor skip one.
      .orderBy(desc(queries.createdAt), desc(queries.id))
      .limit(limit)
      .offset(offset)
      .all()
  );
}

/**
 * Retrieve a single query with its contexts and media. Returns null if not found. A Deep Research
 * report's references (up to megabytes of frozen records) are left out: the page reads them from the
 * run's events, follow-ups from getDrReportSource.
 */
export function getQueryWithContexts(queryId: string) {
  const { references: _references, ...columns } = getTableColumns(queries);
  const row = db.select(columns).from(queries).where(eq(queries.id, queryId)).get();

  if (row === undefined) return null;

  // Full rows on purpose: every context column is forwarded to the client and the SSE replay.
  const ctxRows = db.select().from(contexts).where(eq(contexts.queryId, queryId)).orderBy(asc(contexts.rank)).all();
  const workIds = [...new Set(ctxRows.map((ctx) => ctx.workId).filter((id): id is string => id != null))];
  const workRows =
    workIds.length > 0
      ? db
          .select({
            id: works.id,
            pdfUrl: works.pdfUrl,
            landingPageUrl: works.landingPageUrl,
            fulltextSource: works.fulltextSource,
            abstract: works.abstract,
            paperType: works.paperType,
          })
          .from(works)
          .where(inArray(works.id, workIds))
          .all()
      : [];
  const workById = new Map(workRows.map((w) => [w.id, w]));
  const papers = batchGetPaperSummaries(workIds);

  const mediaRows = db
    .select({
      id: media.id,
      contextId: media.contextId,
      mediaType: media.mediaType,
      tableMarkdown: media.tableMarkdown,
      description: media.description,
    })
    .from(media)
    .where(eq(media.queryId, queryId))
    .all();
  const mediaByCtx = new Map<string, typeof mediaRows>();
  for (const m of mediaRows) {
    const arr = mediaByCtx.get(m.contextId) ?? [];
    arr.push(m);
    mediaByCtx.set(m.contextId, arr);
  }

  // Read now, not stored with the run: labels arrive after a paper is ingested and change when it is relabelled.
  const discourseMasks = discourseMasksOfContexts(ctxRows.map((ctx) => ctx.id));
  const sectionKinds = enclosingSectionKinds(ctxRows.map((ctx) => ctx.id));

  return {
    ...row,
    timings: row.timings !== null ? timingsSchema.parse(JSON.parse(row.timings)) : null,
    candidateTrace: row.candidateTrace !== null ? jsonArraySchema.parse(JSON.parse(row.candidateTrace)) : null,
    concepts: row.concepts !== null ? evidenceConceptsSchema.parse(JSON.parse(row.concepts)) : null,
    aspects: row.aspects !== null ? questionAspectsSchema.parse(JSON.parse(row.aspects)) : null,
    rationaleNotice:
      row.rationaleNotice !== null ? evidenceRationaleNoticeSchema.parse(JSON.parse(row.rationaleNotice)) : null,
    mentions: paperMentionsSchema.parse(JSON.parse(row.mentions)),
    filters: parseStoredFilters(row.filters) ?? null,
    contexts: ctxRows.map((ctx) => {
      const work = ctx.workId != null ? workById.get(ctx.workId) : undefined;
      const paper = ctx.workId != null ? papers.get(ctx.workId) : undefined;
      const rationale = ctx.rationale != null ? evidenceRationaleSchema.parse(JSON.parse(ctx.rationale)) : null;
      return {
        ...ctx,
        paperId: ctx.workId ?? null,
        docAuthors: safeParseAuthors(ctx.docAuthors),
        docQuartile: paper?.quartile ?? null,
        extractionIssue:
          ctx.extractionIssue != null ? extractionIssueSchema.parse(JSON.parse(ctx.extractionIssue)) : null,
        rationale,
        discourseMask: discourseMasks.get(ctx.id) ?? 0,
        sectionKind: sectionKinds.get(ctx.id) ?? null,
        pdfUrl: paper != null ? storedPdfUrl(paper.paperId, paper.hasLocalPdf) : null,
        fulltextSource: work?.fulltextSource ?? null,
        externalUrl:
          work?.landingPageUrl ?? work?.pdfUrl ?? (ctx.docDoi != null ? `https://doi.org/${ctx.docDoi}` : null),
        media: (mediaByCtx.get(ctx.id) ?? []).map((m) => ({
          mediaType: m.mediaType,
          url: `/api/media/${m.id}`,
          tableMarkdown: m.tableMarkdown,
          description: m.description,
        })),
      };
    }),
  };
}
