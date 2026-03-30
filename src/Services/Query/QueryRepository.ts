import { db } from "@/DB/Client";
import { queries, queryFilters, contexts, media } from "@/DB/Schema";
import { SSE_WRITE_ERROR } from "@/Lib/SSE";
import { safeParseAuthors } from "@/Lib/Evidence";
import { timingsSchema, jsonArraySchema } from "@/Types/Query";
import type { QueryFilters } from "@/Types/Query";
import { eq, desc, and, asc } from "drizzle-orm";

/** Update query status (e.g. queued → searching, searching → answering). */
export function updateQueryStatus(queryId: string, status: string): void {
  db.update(queries).set({ status }).where(eq(queries.id, queryId)).run();
}

/** Persist user/planner filters for a query. Boolean fields are stored as 0/1 integers. */
export function insertQueryFilters(queryId: string, filters: QueryFilters): void {
  db.insert(queryFilters)
    .values({
      queryId,
      minYear: filters.minYear,
      maxYear: filters.maxYear,
      minCitationCount: filters.minCitationCount,
      minSourceQuality: filters.minSourceQuality,
      minImpactFactor: filters.minImpactFactor,
      maxSciQuartile: filters.maxSciQuartile,
      excludeWarned: filters.excludeWarned === true ? 1 : 0,
      excludeRetracted: filters.excludeRetracted === true ? 1 : 0,
    })
    .run();
}

/** Persist the final answer text. */
export function updateQueryAnswer(queryId: string, answer: string): void {
  db.update(queries).set({ answer }).where(eq(queries.id, queryId)).run();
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
      errorMessage: opts.errorMessage,
    })
    .where(eq(queries.id, queryId))
    .run();
}

/** Handle abort: distinguish SSE write failure from user cancellation. */
export function finalizeQueryAbort(queryId: string, signal?: AbortSignal): void {
  const isSseError = signal != null && signal.reason === SSE_WRITE_ERROR;
  const status = isSseError ? "error" : "cancelled";
  const errorMessage = isSseError ? "SSE connection lost" : undefined;
  db.update(queries)
    .set({ status, errorMessage, completedAt: new Date().toISOString() })
    .where(eq(queries.id, queryId))
    .run();
}

/** Mark query as errored with a message. */
export function setQueryError(queryId: string, message: string): void {
  db.update(queries)
    .set({ status: "error", errorMessage: message, completedAt: new Date().toISOString() })
    .where(eq(queries.id, queryId))
    .run();
}

/** Insert a new query row (status = "queued"). */
export function insertQuery(queryId: string, question: string, searchMode: string, libraryId: string): void {
  db.insert(queries).values({ id: queryId, question, searchMode, libraryId, status: "queued" }).run();
}

/** List recent queries for a library, ordered by createdAt desc. */
export function listQueries(libraryId: string) {
  return db
    .select({
      id: queries.id,
      question: queries.question,
      searchMode: queries.searchMode,
      status: queries.status,
      createdAt: queries.createdAt,
      completedAt: queries.completedAt,
      duration: queries.duration,
    })
    .from(queries)
    .where(eq(queries.libraryId, libraryId))
    .orderBy(desc(queries.createdAt))
    .limit(50)
    .all();
}

/** Retrieve a single query with its contexts and media. Returns null if not found. */
export function getQueryWithContexts(queryId: string, libraryId: string) {
  const row = db
    .select()
    .from(queries)
    .where(and(eq(queries.id, queryId), eq(queries.libraryId, libraryId)))
    .get();

  if (row === undefined) return null;

  const ctxRows = db.select().from(contexts).where(eq(contexts.queryId, queryId)).orderBy(asc(contexts.rank)).all();

  const mediaRows = db.select().from(media).where(eq(media.queryId, queryId)).all();
  const mediaByCtx = new Map<string, typeof mediaRows>();
  for (const m of mediaRows) {
    const arr = mediaByCtx.get(m.contextId) ?? [];
    arr.push(m);
    mediaByCtx.set(m.contextId, arr);
  }

  return {
    ...row,
    timings: row.timings !== null ? timingsSchema.parse(JSON.parse(row.timings)) : null,
    references: row.references !== null ? jsonArraySchema.parse(JSON.parse(row.references)) : null,
    candidateTrace: row.candidateTrace !== null ? jsonArraySchema.parse(JSON.parse(row.candidateTrace)) : null,
    contexts: ctxRows.map((ctx) => ({
      ...ctx,
      docAuthors: safeParseAuthors(ctx.docAuthors),
      media: (mediaByCtx.get(ctx.id) ?? []).map((m) => ({
        mediaType: m.mediaType,
        filePath: m.filePath,
        tableMarkdown: m.tableMarkdown,
        description: m.description,
      })),
    })),
  };
}
