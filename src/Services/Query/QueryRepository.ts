import { db } from "@/DB/Client";
import { queries, queryFilters, works } from "@/DB/Schema";
import { SSE_WRITE_ERROR } from "@/Lib/SSE";
import type { QueryFilters } from "@/Types/Query";
import { eq, count } from "drizzle-orm";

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

/** Count works in a library (used for answer prompt context). */
export function getLibraryWorkCount(libraryId: string): number {
  return db.select({ n: count() }).from(works).where(eq(works.libraryId, libraryId)).get()?.n ?? 0;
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
  db.update(queries).set({ status, errorMessage }).where(eq(queries.id, queryId)).run();
}

/** Mark query as errored with a message. */
export function setQueryError(queryId: string, message: string): void {
  db.update(queries)
    .set({ status: "error", errorMessage: message, completedAt: new Date().toISOString() })
    .where(eq(queries.id, queryId))
    .run();
}
