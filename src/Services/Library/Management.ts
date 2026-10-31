import { db } from "@/DB/Client";
import type { LibraryOrigin } from "@/Types/Library";
import { libraries, queries, libraryWorks } from "@/DB/Schema";
import { NotFoundError, BadRequestError, ConflictError } from "@/Lib/ApiError";
import { eq, and, inArray, ne } from "drizzle-orm";
import { randomBytes } from "node:crypto";

/** List all libraries ordered by last accessed */
export function listLibraries() {
  return db.select().from(libraries).all();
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

/** Delete a library, the runs scoped to it and its paper tags; runs over every library are kept */
export async function deleteLibrary(id: string) {
  if (id === "default") throw new BadRequestError("Cannot delete the default library");

  // Verify library exists
  getLibrary(id);

  // Block deletion if any queries are actively running on this library
  const activeQueries = db
    .select({ id: queries.id })
    .from(queries)
    .where(and(inArray(queries.status, ["queued", "searching", "answering"]), eq(queries.libraryId, id)))
    .all();
  if (activeQueries.length > 0) {
    throw new ConflictError(`Cannot delete library: ${activeQueries.length} active query(s) still running`);
  }

  // 1. Runs that searched only this library go with it (their contexts, filters, media and events
  //    cascade). Runs over every library (every DR run, including those from before the scope
  //    column) only ingested here: queries.library_id ON DELETE SET NULL keeps them, without a library.
  //    library_works ON DELETE CASCADE handles junction rows when library is deleted
  //    Orphaned works (no remaining library tags) cleaned on next startup
  db.transaction((tx) => {
    tx.delete(queries)
      .where(
        and(eq(queries.libraryId, id), eq(queries.libraryScope, "library"), ne(queries.searchMode, "deep_research")),
      )
      .run();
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
