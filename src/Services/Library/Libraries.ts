import { db } from "@/DB/Client";
import type { LibraryDeletionImpact, LibraryOrigin } from "@/Types/Library";
import { libraries, queries, libraryWorks, works } from "@/DB/Schema";
import { NotFoundError, BadRequestError, ConflictError, InternalError } from "@/Lib/Errors/ApiError";
import { eq, and, ne, count, notExists, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { randomBytes } from "node:crypto";
import { findActiveQueryTaskIds } from "@/Services/Query/HistoryRepository";

/** List libraries, or only those of one origin (pickers offer the user's own, not Deep Research's hidden ones) */
export function listLibraries(origin?: LibraryOrigin) {
  return db
    .select()
    .from(libraries)
    .where(origin != null ? eq(libraries.origin, origin) : undefined)
    .all();
}

/** A library by ID, or null when it does not exist (e.g. a run's collection the user deleted) */
export function findLibrary(id: string) {
  return db.select().from(libraries).where(eq(libraries.id, id)).get() ?? null;
}

/** Get a single library by ID */
export function getLibrary(id: string) {
  const row = findLibrary(id);
  if (row == null) throw new NotFoundError(`Library not found: ${id}`);
  return row;
}

/** Create a new library. ID is always auto-generated. */
export function createLibrary(displayName: string, description?: string, origin: LibraryOrigin = "user") {
  const id = `lib-${randomBytes(6).toString("hex")}`;

  db.insert(libraries)
    .values({ id, displayName, description: description ?? null, origin })
    .run();
  return getLibrary(id);
}

const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set(["queued", "searching", "answering"]);

/** Count queries on this library that are still active (by stored status, running task, or running follow-up). */
function countRunningQueriesForLibrary(id: string): number {
  const rows = db
    .select({ id: queries.id, status: queries.status })
    .from(queries)
    .where(eq(queries.libraryId, id))
    .all();
  const active = findActiveQueryTaskIds(rows.map((r) => r.id));
  for (const row of rows) {
    if (ACTIVE_RUN_STATUSES.has(row.status)) active.add(row.id);
  }
  return active.size;
}

/**
 * The runs that go with a library: quick searches over that library alone. Runs over every library
 * (every DR run, including those from before the scope column) only ingested there: they are kept.
 */
function runsScopedTo(id: string) {
  return and(eq(queries.libraryId, id), eq(queries.libraryScope, "library"), ne(queries.searchMode, "deep_research"));
}

/** What deleteLibrary would do to this library's papers and runs, for the user to read before confirming. */
export function getLibraryDeletionImpact(id: string): LibraryDeletionImpact {
  getLibrary(id);
  const other = alias(libraryWorks, "other_tags");
  const papers = db.select({ n: count() }).from(libraryWorks).where(eq(libraryWorks.libraryId, id)).get()?.n ?? 0;
  const onlyHere =
    db
      .select({ n: count() })
      .from(libraryWorks)
      .where(
        and(
          eq(libraryWorks.libraryId, id),
          notExists(
            db
              .select({ workId: other.workId })
              .from(other)
              .where(and(eq(other.workId, libraryWorks.workId), ne(other.libraryId, id))),
          ),
        ),
      )
      .get()?.n ?? 0;
  const runs = (where: SQL | undefined) => db.select({ n: count() }).from(queries).where(where).get()?.n ?? 0;
  const runsDeleted = runs(runsScopedTo(id));
  return {
    papers,
    onlyHere,
    runsDeleted,
    runsKept: runs(eq(queries.libraryId, id)) - runsDeleted,
    running: countRunningQueriesForLibrary(id),
  };
}

/** Delete a library, the runs scoped to it and its paper tags; runs over every library are kept */
export async function deleteLibrary(id: string) {
  if (id === "default") throw new BadRequestError("Cannot delete the default library");

  // Verify library exists
  getLibrary(id);

  // Block deletion if any queries or follow-ups are actively running on this library
  const running = countRunningQueriesForLibrary(id);
  if (running > 0) {
    throw new ConflictError(`Cannot delete library: ${running} active query(s) or follow-up(s) still running`);
  }

  // 1. Runs that searched only this library go with it (their contexts, filters, media and events
  //    cascade); the others are kept, queries.library_id ON DELETE SET NULL leaving them without a library.
  //    library_works ON DELETE CASCADE handles junction rows when library is deleted
  //    Orphaned works (no remaining library tags) cleaned on next startup
  db.transaction((tx) => {
    tx.delete(queries).where(runsScopedTo(id)).run();
    tx.delete(libraryWorks).where(eq(libraryWorks.libraryId, id)).run();
    tx.delete(libraries).where(eq(libraries.id, id)).run();
  });
}

/** Rename a library's display name */
export function renameLibrary(id: string, displayName: string) {
  getLibrary(id); // verify exists
  db.update(libraries).set({ displayName }).where(eq(libraries.id, id)).run();
  return getLibrary(id);
}

/**
 * Tag a paper with a library. No data copy — papers are globally unique,
 * libraries are tags (junction table). Returns false when the library already held it.
 */
export function addPaperToLibrary(sourceWorkId: string, targetLibraryId: string): boolean {
  if (!/^[\w-]+$/.test(sourceWorkId)) throw new InternalError("Invalid sourceWorkId format");
  getLibrary(targetLibraryId);
  const source = db.select({ id: works.id }).from(works).where(eq(works.id, sourceWorkId)).get();
  if (source == null) throw new NotFoundError(`Source work not found: ${sourceWorkId}`);

  const result = db
    .insert(libraryWorks)
    .values({ libraryId: targetLibraryId, workId: sourceWorkId })
    .onConflictDoNothing()
    .run();
  return result.changes > 0;
}
