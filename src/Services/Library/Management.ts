import { db } from "@/DB/Client";
import type { LibraryOrigin } from "@/Types/Library";
import { libraries, queries, libraryWorks } from "@/DB/Schema";
import { NotFoundError, BadRequestError, ConflictError } from "@/Lib/ApiError";
import { log } from "@/Lib/Logger";
import { eq, and, or, inArray } from "drizzle-orm";
import { randomBytes } from "node:crypto";

/** In-process cache — initialized once at startup via initActiveLibrary() */
let activeLibraryId = "default";

/**
 * Read is_active from DB and cache in-process. Called once at end of initializeDatabase().
 * Repairs inconsistent states: zero-active → activate default; multi-active → keep first, deactivate rest.
 */
export function initActiveLibrary(): void {
  const activeRows = db.select().from(libraries).where(eq(libraries.isActive, 1)).all();

  if (activeRows.length === 1) {
    const row = activeRows[0];
    if (row != null) activeLibraryId = row.id;
    return;
  }

  if (activeRows.length === 0) {
    // Zero active — activate default
    log.warn({ module: "Library" }, "No active library found, activating default");
    db.update(libraries).set({ isActive: 1 }).where(eq(libraries.id, "default")).run();
    activeLibraryId = "default";
    return;
  }

  // Multi-active — keep first, deactivate rest (single transaction to avoid crash leaving zero-active)
  log.warn({ module: "Library" }, `${activeRows.length} active libraries found, repairing to single-active`);
  const first = activeRows[0];
  const keepId = first != null ? first.id : "default";
  db.transaction((tx) => {
    tx.update(libraries).set({ isActive: 0 }).run();
    tx.update(libraries).set({ isActive: 1 }).where(eq(libraries.id, keepId)).run();
  });
  activeLibraryId = keepId;
}

/** Get the current active library ID (in-process, no DB hit) */
export function getCurrentLibraryId(): string {
  return activeLibraryId;
}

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

/** Switch to a different library (atomic SQLite transaction: check + switch) */
export function switchLibrary(id: string) {
  // Verify library exists (outside transaction — read-only)
  getLibrary(id);

  // Queries snapshot libraryId at creation — switching doesn't affect running queries.
  db.transaction((tx) => {
    tx.update(libraries).set({ isActive: 0 }).run();
    tx.update(libraries).set({ isActive: 1 }).where(eq(libraries.id, id)).run();
  });

  // Update in-process cache (after transaction commits successfully)
  activeLibraryId = id;

  // Update lastAccessedAt
  db.update(libraries).set({ lastAccessedAt: new Date().toISOString() }).where(eq(libraries.id, id)).run();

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

  // If currently on this library, switch to default first
  if (activeLibraryId === id) {
    switchLibrary("default");
  }

  // 1. Runs that searched every library (every DR run) only used this one as their ingest
  //    target, so they move to the default library; runs scoped to this library go with it.
  //    queries CASCADE → contexts + queryFilters + media + drEvents
  //    library_works ON DELETE CASCADE handles junction rows when library is deleted
  //    Orphaned works (no remaining library tags) cleaned on next startup
  db.transaction((tx) => {
    tx.update(queries)
      .set({ libraryId: "default" })
      .where(
        and(eq(queries.libraryId, id), or(eq(queries.libraryScope, "all"), eq(queries.searchMode, "deep_research"))),
      )
      .run();
    tx.delete(queries).where(eq(queries.libraryId, id)).run();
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
