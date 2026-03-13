import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as lancedb from "@lancedb/lancedb";
import * as schema from "@/db/schema";
import { mkdirSync, existsSync } from "node:fs";

const DATA_DIR = "data";
const DB_PATH = `${DATA_DIR}/app.db`;
const LANCE_DIR = `${DATA_DIR}/lancedb`;

function ensureDataDir(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
}

function createSqliteDb(): Database {
  ensureDataDir();
  const sqlite = new Database(DB_PATH);
  sqlite.exec("PRAGMA journal_mode = WAL");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec("PRAGMA busy_timeout = 5000");
  return sqlite;
}

const sqlite = createSqliteDb();
export const db = drizzle(sqlite, { schema });

// Expose raw SQLite connection (for FTS5 native queries)
export { sqlite };

// --- LanceDB (lazy connection) ---

let lanceConnection: lancedb.Connection | null = null;

export async function getLanceDb(): Promise<lancedb.Connection> {
  lanceConnection ??= await lancedb.connect(LANCE_DIR);
  return lanceConnection;
}
