/** Which works a local retrieval may return: library scope and cited-paper limits as ANN and FTS filters. */

import { db } from "@/DB/Client";
import { libraryWorks } from "@/DB/Schema";
import { listOrphanWorkIds } from "@/Services/Ingestion/IngestionRepository";
import { and, inArray } from "drizzle-orm";
import type { LibraryScope } from "@/Types/Library";
import { lanceInFilter } from "@/Lib/Vector/LanceFilter";

/** The works a scope reads, narrowed to paperIds; every library unnarrowed is never listed (annScopeFilter). */
export function scopedWorkIds(scope: LibraryScope, paperIds?: string[]): string[] {
  if (scope !== "all" && scope.length === 0) return [];
  return db
    .selectDistinct({ workId: libraryWorks.workId })
    .from(libraryWorks)
    .where(
      and(
        scope === "all" ? undefined : inArray(libraryWorks.libraryId, scope),
        paperIds != null ? inArray(libraryWorks.workId, paperIds) : undefined,
      ),
    )
    .all()
    .map((row) => row.workId);
}

/**
 * The LanceDB filter for a scope, or null when no paper is in it. Every library reads the whole table
 * (`where` undefined) but for papers removed from their last library this session, which keep their
 * vectors until the startup cleanup; no other vector outlives its work (cleanupLanceDbForWorks).
 * Listing all 2.3k work ids instead cost ~1 ms to build and ~12 ms more per search.
 */
export function annScopeFilter(scope: LibraryScope, paperIds?: string[]): { where: string | undefined } | null {
  if (scope === "all" && paperIds == null) {
    const orphans = listOrphanWorkIds();
    return { where: orphans.length === 0 ? undefined : `NOT (${lanceInFilter("workId", orphans)})` };
  }
  const workIds = scopedWorkIds(scope, paperIds);
  return workIds.length === 0 ? null : { where: lanceInFilter("workId", workIds) };
}

/** The FTS clause keeping a view in scope: any library tags its paper, or one of the named ones does. */
export function ftsScopeFilter(scope: LibraryScope): { clause: string; params: string[] } {
  if (scope === "all")
    return { clause: "AND EXISTS (SELECT 1 FROM library_works lw WHERE lw.work_id = rv.work_id)", params: [] };
  return {
    clause: `AND rv.work_id IN (SELECT work_id FROM library_works WHERE library_id IN (${scope.map(() => "?").join(",")}))`,
    params: scope,
  };
}
