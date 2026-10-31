/**
 * Structural migrations SQLite cannot do with ADD COLUMN. Each checks the live schema and does
 * nothing once applied, so initializeDatabase runs them on every start.
 */

import { z } from "zod";
import { sqlite } from "@/DB/Client";
import { log } from "@/Lib/Logger";

/**
 * A run's library: the one it searched ('library' scope), or for a search over every library its
 * ingest target, null when it ingests nothing (a local search, a DR run before its collection exists).
 */
export const QUERIES_DDL = `
  CREATE TABLE IF NOT EXISTS queries (
    id TEXT PRIMARY KEY,
    question TEXT NOT NULL,
    title TEXT,
    search_mode TEXT NOT NULL,
    library_id TEXT REFERENCES libraries(id) ON DELETE SET NULL,
    library_scope TEXT NOT NULL DEFAULT 'library',
    list_only INTEGER NOT NULL DEFAULT 0,
    concepts TEXT,
    aspects TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    answer TEXT,
    raw_answer TEXT,
    "references" TEXT,
    cost REAL,
    duration REAL,
    timings TEXT,
    candidate_trace TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    completed_at TEXT,
    error_message TEXT
  )`;

export const QUERIES_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_queries_status ON queries(status)",
  "CREATE INDEX IF NOT EXISTS idx_queries_created ON queries(created_at)",
  "CREATE INDEX IF NOT EXISTS idx_queries_library ON queries(library_id)",
  "CREATE INDEX IF NOT EXISTS idx_queries_library_created ON queries(library_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_queries_status_library ON queries(status, library_id)",
];

/** The columns of QUERIES_DDL; a database with any other column is not rebuilt blindly. */
const QUERY_COLUMNS = [
  "id",
  "question",
  "title",
  "search_mode",
  "library_id",
  "library_scope",
  "list_only",
  "concepts",
  "aspects",
  "status",
  "answer",
  "raw_answer",
  "references",
  "cost",
  "duration",
  "timings",
  "candidate_trace",
  "created_at",
  "completed_at",
  "error_message",
];

const tableInfoSchema = z.array(z.object({ name: z.string(), notnull: z.number() }));
const foreignKeyListSchema = z.array(z.object({ table: z.string() }));
const tableNamesSchema = z.array(z.object({ name: z.string() }));

function tableInfo(table: string) {
  return tableInfoSchema.parse(sqlite.prepare(`PRAGMA table_info("${table}")`).all());
}

/** Tables whose foreign keys point at `parent`, with `parent` itself. */
function referencingTables(parent: string): string[] {
  const tables = tableNamesSchema
    .parse(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all())
    .map((row) => row.name);
  const children = tables.filter((table) =>
    foreignKeyListSchema
      .parse(sqlite.prepare(`PRAGMA foreign_key_list("${table}")`).all())
      .some((key) => key.table === parent),
  );
  return [parent, ...children];
}

function foreignKeyViolations(tables: readonly string[]): number {
  return tables.reduce((sum, table) => sum + sqlite.prepare(`PRAGMA foreign_key_check("${table}")`).all().length, 0);
}

/**
 * queries.library_id was NOT NULL DEFAULT 'default', so a search over every library had to name one
 * it never used. SQLite cannot drop NOT NULL in place: the table is rebuilt with the same rows (columns
 * an old database lacks take their defaults) while foreign keys are off, so the tables that point at
 * queries keep their rows; the rebuild aborts if it would leave a broken reference.
 */
export function migrateNullableQueryLibrary(): void {
  const columns = tableInfo("queries");
  if (columns.find((column) => column.name === "library_id")?.notnull !== 1) return;
  const unknown = columns.map((column) => column.name).filter((name) => !QUERY_COLUMNS.includes(name));
  if (unknown.length > 0) throw new Error(`queries has columns the rebuild does not know: ${unknown.join(", ")}`);
  const list = columns.map((column) => `"${column.name}"`).join(", ");
  const checked = referencingTables("queries");
  const before = foreignKeyViolations(checked);
  sqlite.pragma("foreign_keys = OFF");
  try {
    sqlite.transaction(() => {
      sqlite.exec(QUERIES_DDL.replace("CREATE TABLE IF NOT EXISTS queries", "CREATE TABLE queries_rebuilt"));
      sqlite.exec(`INSERT INTO queries_rebuilt (${list}) SELECT ${list} FROM queries`);
      sqlite.exec("DROP TABLE queries");
      sqlite.exec("ALTER TABLE queries_rebuilt RENAME TO queries");
      for (const statement of QUERIES_INDEXES) sqlite.exec(statement);
      const after = foreignKeyViolations(checked);
      if (after > before) throw new Error(`Rebuilding queries would break ${after - before} foreign key reference(s)`);
    })();
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
  log.info({ module: "DB" }, "queries.library_id may now be null (a search over every library has no library)");
}

/** Columns queries gained after the rebuild above; a database rebuilt before them adds them here. */
export function addQueryColumns(): void {
  const present = new Set(tableInfo("queries").map((column) => column.name));
  // A list-only search (evidence without a generated answer) keeps that mode for replays and reruns.
  if (!present.has("list_only")) sqlite.exec("ALTER TABLE queries ADD COLUMN list_only INTEGER NOT NULL DEFAULT 0");
  // What a list-only search's passages are checked against: retrieval concepts and question aspects (JSON).
  for (const name of ["concepts", "aspects"]) {
    if (!present.has(name)) sqlite.exec(`ALTER TABLE queries ADD COLUMN ${name} TEXT`);
  }
}

/** The shared "current library" is gone (2026-10-31); nothing reads libraries.is_active any more. */
export function dropLibraryActiveFlag(): void {
  if (!tableInfo("libraries").some((column) => column.name === "is_active")) return;
  sqlite.exec("DROP INDEX IF EXISTS idx_libraries_single_active");
  sqlite.exec("ALTER TABLE libraries DROP COLUMN is_active");
  log.info({ module: "DB" }, "Dropped libraries.is_active (no shared current library)");
}
