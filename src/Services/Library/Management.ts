import { db, getLanceDb } from "@/DB/Client";
import { libraries, works, queries, evidenceObjects, retrievalViews, contexts, media, queryFilters } from "@/DB/Schema";
import { assertSafeLibraryId } from "@/Types/Library";
import { NotFoundError, BadRequestError, ConflictError } from "@/Lib/ApiError";
import { eq, and, inArray } from "drizzle-orm";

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
    console.warn("[Library] No active library found, activating default");
    db.update(libraries).set({ isActive: 1 }).where(eq(libraries.id, "default")).run();
    activeLibraryId = "default";
    return;
  }

  // Multi-active — keep first, deactivate rest (single transaction to avoid crash leaving zero-active)
  console.warn(`[Library] ${activeRows.length} active libraries found, repairing to single-active`);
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

/** Get a single library by ID */
export function getLibrary(id: string) {
  const row = db.select().from(libraries).where(eq(libraries.id, id)).get();
  if (row == null) throw new NotFoundError(`Library not found: ${id}`);
  return row;
}

/** Create a new library */
export function createLibrary(id: string, displayName: string, description?: string) {
  const existing = db.select().from(libraries).where(eq(libraries.id, id)).get();
  if (existing != null) throw new ConflictError(`Library already exists: ${id}`);

  db.insert(libraries)
    .values({ id, displayName, description: description ?? null })
    .run();
  return getLibrary(id);
}

/** Switch to a different library (atomic SQLite transaction: check + switch) */
export function switchLibrary(id: string) {
  // Verify library exists (outside transaction — read-only)
  getLibrary(id);

  // Atomic: check active queries + switch is_active in one transaction.
  // This prevents the race where a query INSERT (with status "queued"/"searching")
  // lands between the check and the switch.
  db.transaction((tx) => {
    const activeQueries = tx
      .select({ id: queries.id, status: queries.status })
      .from(queries)
      .where(and(inArray(queries.status, ["queued", "searching", "answering"]), eq(queries.libraryId, activeLibraryId)))
      .all();

    // Any query with active DB status blocks the switch — don't consult progressMap.
    // A "queued" row may not have a progressMap entry yet (race window between INSERT
    // and progressMap.set), so checking only the DB status is the safe approach.
    if (activeQueries.length > 0) {
      throw new ConflictError(`Cannot switch library: ${activeQueries.length} active query(s) in current library`);
    }

    tx.update(libraries).set({ isActive: 0 }).run();
    tx.update(libraries).set({ isActive: 1 }).where(eq(libraries.id, id)).run();
  });

  // Update in-process cache (after transaction commits successfully)
  activeLibraryId = id;

  // Update lastAccessedAt
  db.update(libraries).set({ lastAccessedAt: new Date().toISOString() }).where(eq(libraries.id, id)).run();

  return getLibrary(id);
}

/** Delete a library and all its data */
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

  // 1. SQLite cascade delete first (source of truth, atomic)
  db.transaction((tx) => {
    // Delete queries and cascade (contexts, media, queryFilters)
    const queryRows = tx.select({ id: queries.id }).from(queries).where(eq(queries.libraryId, id)).all();
    for (const q of queryRows) {
      tx.delete(media).where(eq(media.queryId, q.id)).run();
      tx.delete(contexts).where(eq(contexts.queryId, q.id)).run();
      tx.delete(queryFilters).where(eq(queryFilters.queryId, q.id)).run();
    }
    tx.delete(queries).where(eq(queries.libraryId, id)).run();

    // Delete works and cascade (evidenceObjects, retrievalViews)
    const workRows = tx.select({ id: works.id }).from(works).where(eq(works.libraryId, id)).all();
    for (const w of workRows) {
      tx.delete(retrievalViews).where(eq(retrievalViews.workId, w.id)).run();
      tx.delete(evidenceObjects).where(eq(evidenceObjects.workId, w.id)).run();
    }
    tx.delete(works).where(eq(works.libraryId, id)).run();

    // Delete library record
    tx.delete(libraries).where(eq(libraries.id, id)).run();
  });

  // 2. LanceDB cleanup (best-effort — orphan cleaner handles failures on next startup)
  try {
    const lanceDb = await getLanceDb();
    const tableNames = await lanceDb.tableNames();
    if (tableNames.includes("embeddings")) {
      const table = await lanceDb.openTable("embeddings");
      await table.delete(`libraryId = '${assertSafeLibraryId(id)}'`);
    }
  } catch (err) {
    console.warn(`[Library] LanceDB cleanup failed for library ${id}: ${(err as Error).message}`);
  }
}

/** Rename a library's display name */
export function renameLibrary(id: string, displayName: string) {
  getLibrary(id); // verify exists
  db.update(libraries).set({ displayName }).where(eq(libraries.id, id)).run();
  return getLibrary(id);
}
