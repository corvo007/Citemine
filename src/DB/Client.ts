import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as lancedb from "@lancedb/lancedb";
import * as schema from "@/DB/Schema";
import { mkdirSync, existsSync } from "node:fs";
import { resolveDataDir } from "@/Lib/Paths";

/**
 * Single source of truth for runtime data location. All persistent state
 * (SQLite, LanceDB, traces, OCR cache, papers, logs, model_capabilities cache,
 * user presets) lives under this directory. Bundle resources (DOI prefixes,
 * english-words, model_capabilities snapshot) ship in `resources/` instead.
 */
export const DATA_DIR = resolveDataDir();
const DB_PATH = `${DATA_DIR}/app.db`;
const LANCE_DIR = `${DATA_DIR}/lancedb`;

function ensureDataDir(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
}

function createSqliteDb(): InstanceType<typeof Database> {
  ensureDataDir();
  const sqlite = new Database(DB_PATH);
  sqlite.exec("PRAGMA journal_mode = WAL");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec("PRAGMA busy_timeout = 5000");
  sqlite.exec("PRAGMA synchronous = NORMAL"); // Safe with WAL, ~2x faster writes
  sqlite.exec("PRAGMA cache_size = -64000"); // 64MB page cache (default ~8MB)
  sqlite.exec("PRAGMA temp_store = MEMORY"); // Keep temp tables in RAM
  sqlite.exec("PRAGMA wal_autocheckpoint = 1000"); // Auto-checkpoint every 1000 pages
  return sqlite;
}

const sqlite = createSqliteDb();
export const db = drizzle(sqlite, { schema });

// Expose raw SQLite connection (for FTS5 native queries)
export { sqlite };

// --- LanceDB (lazy connection, self-healing on failure) ---

let lancePromise: Promise<lancedb.Connection> | null = null;
const lanceTableCache = new Map<string, Promise<lancedb.Table | null>>();

export function getLanceDb(): Promise<lancedb.Connection> {
  if (lancePromise != null) return lancePromise;
  const p = lancedb.connect(LANCE_DIR);
  lancePromise = p;
  // Reset on rejection so next call retries instead of returning cached rejected promise
  p.catch(() => {
    if (lancePromise === p) lancePromise = null;
  });
  return p;
}

/**
 * Open and cache a LanceDB read handle for `tableName` (returns null when the table does not exist yet).
 * LanceDB handles pin a manifest snapshot, so every write, delete, index rebuild, or table drop MUST
 * call `invalidateLanceTableCache()` so subsequent reads open the updated manifest.
 */
export function getCachedLanceTable(tableName: string): Promise<lancedb.Table | null> {
  const cached = lanceTableCache.get(tableName);
  if (cached != null) return cached;
  const pending = (async (): Promise<lancedb.Table | null> => {
    const lanceDb = await getLanceDb();
    const names = await lanceDb.tableNames();
    return names.includes(tableName) ? lanceDb.openTable(tableName) : null;
  })();
  lanceTableCache.set(tableName, pending);
  pending.then(
    (table) => {
      if (table == null && lanceTableCache.get(tableName) === pending) lanceTableCache.delete(tableName);
    },
    () => {
      if (lanceTableCache.get(tableName) === pending) lanceTableCache.delete(tableName);
    },
  );
  return pending;
}

/** Invalidate cached LanceDB read handle(s) after any write, delete, index rebuild, or table swap. */
export function invalidateLanceTableCache(tableName?: string): void {
  if (tableName == null) lanceTableCache.clear();
  else lanceTableCache.delete(tableName);
}
