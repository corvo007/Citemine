import { sqlite, db, getLanceDb, DATA_DIR } from "@/DB/Client";
import { settings, works, libraries } from "@/DB/Schema";
import { storedSettingsSchema } from "@/Types/Settings";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { SCHEMA_STATEMENTS } from "@/DB/SchemaSql";
import { createQueryHistoryFts } from "@/DB/QueryHistoryFts";
import { eq, count, inArray } from "drizzle-orm";
import { log } from "@/Lib/Logger";
import { getReadTableName, initFromDb } from "@/Lib/EmbeddingTableRouter";
import { Index, type Table } from "@lancedb/lancedb";
import { z } from "zod";
import { cleanupLanceDbForWorks } from "@/Services/Ingestion/EmbeddingWriter";
import { lanceInFilter } from "@/Lib/LanceFilter";
import { maintainWorksAtStartup } from "@/Services/Ingestion/WorkMaintenance";

/**
 * Initialize database: create tables, seed settings, ensure cross-store consistency.
 * No migrations until a release has other people's data (docs/plans/2026-10-31-schema-single-source.md):
 * tables come from Schema.ts only, and a schema change reaches an existing database by `yarn db:push`.
 */
export async function initializeDatabase(): Promise<void> {
  // 1. Create all tables from Drizzle schema (idempotent via IF NOT EXISTS)
  createTables();

  // 2. FTS5 virtual table + sync triggers
  createFts5();
  createQueryHistoryFts();

  // 3. Seed default library
  seedDefaultLibrary();

  // 4. Seed settings from DEFAULT_STORED_SETTINGS (if empty)
  seedSettings();

  // 5. Initialize embedding table router from DB (must run after settings exist, before vectors are removed)
  initFromDb();

  // Defer cross-store maintenance until after the server is ready.
  const consistencyTimer = setTimeout(() => {
    ensureCrossStoreConsistency().catch((err) =>
      log.warn({ module: "DB" }, `Cross-store consistency check failed: ${(err as Error).message}`),
    );
  }, 5_000);
  consistencyTimer.unref();
  await maintainWorksAtStartup();

  log.info({ module: "DB" }, "SQLite + LanceDB initialized");
}

// ─── Table creation ───

function createTables(): void {
  migrateColumns();
  for (const statement of SCHEMA_STATEMENTS) sqlite.exec(statement);
}

/** Safe incremental column addition for existing local databases */
function migrateColumns(): void {
  const ensureColumn = (table: string, column: string, def: string) => {
    try {
      const info = sqlite.pragma(`table_info(${table})`) as Array<{ name: string }>;
      if (!info.some((col) => col.name === column)) {
        sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
      }
    } catch {
      // Ignore if table does not exist yet
    }
  };

  ensureColumn("works", "discourse_status", "text DEFAULT 'pending' NOT NULL");
  ensureColumn("retrieval_views", "discourse_mask", "integer DEFAULT 0 NOT NULL");
  ensureColumn("retrieval_views", "dominant_role", "text");
  ensureColumn("retrieval_views", "macro_section", "text DEFAULT 'other' NOT NULL");
  ensureColumn("contexts", "discourse_mask", "integer");
  ensureColumn("contexts", "dominant_role", "text");
  ensureColumn("contexts", "macro_section", "text");
}

// ─── FTS5 ───

function createFts5(): void {
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS retrieval_views_fts USING fts5(
      content, tokenize='unicode61', content='retrieval_views', content_rowid='rowid'
    )
  `);
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_insert AFTER INSERT ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END
  `);
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_delete AFTER DELETE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    END
  `);
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_update AFTER UPDATE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END
  `);
}

// ─── Seeding ───

function seedDefaultLibrary(): void {
  const existing = db.select().from(libraries).where(eq(libraries.id, "default")).get();
  if (existing == null) {
    db.insert(libraries).values({ id: "default", displayName: "Default" }).run();
    log.info({ module: "DB" }, "Created default library");
  }
}

function seedSettings(): void {
  const existing = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (existing == null) {
    const fresh = storedSettingsSchema.parse(DEFAULT_STORED_SETTINGS);
    db.insert(settings)
      .values({
        id: 1,
        payload: JSON.stringify(fresh),
        reindexRequired: 0,
      })
      .run();
    log.info({ module: "DB" }, "Seeded settings from DEFAULT_STORED_SETTINGS");
  } else {
    // Settings that no longer parse are never replaced silently: they hold the API keys.
    const problem = settingsProblem(existing.payload);
    if (problem == null) return;
    if (process.env["CITEMINE_RESET_SETTINGS"] !== "1") {
      throw new Error(
        `Stored settings do not fit the current settings schema: ${problem}. Fix settings.payload in ${DATA_DIR}/app.db, ` +
          `or reset settings to defaults by starting once with CITEMINE_RESET_SETTINGS=1 ` +
          `(API keys are cleared; presets in ${DATA_DIR}/presets are kept and can be applied again).`,
      );
    }
    log.warn({ module: "DB" }, `CITEMINE_RESET_SETTINGS=1: settings did not parse (${problem}); reset to defaults`);
    const fresh = storedSettingsSchema.parse(DEFAULT_STORED_SETTINGS);
    db.update(settings)
      .set({
        payload: JSON.stringify(fresh),
        reindexRequired: 1,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(settings.id, 1))
      .run();
  }
}

/** Why a stored settings payload does not parse, or null when it does. */
function settingsProblem(payload: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch (err) {
    return `not JSON (${(err as Error).message})`;
  }
  const parsed = storedSettingsSchema.safeParse(raw);
  if (parsed.success) return null;
  return parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
}

// ─── Cross-store consistency ───

async function ensureCrossStoreConsistency(): Promise<void> {
  const lanceDb = await getLanceDb();
  const worksCount = db.select({ n: count() }).from(works).get()?.n ?? 0;
  const tableNames = await lanceDb.tableNames();
  const activeTable = getReadTableName();

  // If SQLite is empty but LanceDB has data → drop all embedding tables
  if (worksCount === 0) {
    for (const tbl of tableNames.filter((t) => t === "embeddings" || t === "embeddings_shadow")) {
      await lanceDb.dropTable(tbl);
      log.info({ module: "DB" }, `Dropped stale LanceDB table '${tbl}' (SQLite was reset)`);
    }
  }

  // Active table only (shadow table is mid-backfill during reindex)
  if (worksCount > 0 && tableNames.includes(activeTable)) {
    await sweepVectorsOfDeletedWorks(await lanceDb.openTable(activeTable));
    // A fresh handle: the sweep deletes through another one.
    const table = await lanceDb.openTable(activeTable);
    await ensureIndexes(table, activeTable);
    await compactTable(table, activeTable);
  }
}

/**
 * Build what the table lacks: the HNSW-SQ vector index and the BTree index on workId (ANN pre-filter
 * and vector deletion by work). Listing indices costs ~250 ms on a table with many delta index
 * segments, so it is listed once.
 */
async function ensureIndexes(table: Table, tableName: string): Promise<void> {
  const indices = await table.listIndices();
  const hasVectorIndex = indices.some((idx) => idx.columns.includes("vector"));
  const hasWorkIdIndex = indices.some((idx) => idx.columns.includes("workId"));
  if (hasVectorIndex && hasWorkIdIndex) return;

  const rowCount = await table.countRows();
  if (rowCount < 256) return;

  if (!hasVectorIndex) {
    log.info({ module: "DB" }, `Building HNSW-SQ vector index on '${tableName}' (${rowCount} rows)...`);
    try {
      await table.createIndex("vector", {
        config: Index.hnswSq({ distanceType: "cosine" }),
      });
      log.info({ module: "DB" }, `Vector index built successfully on '${tableName}'`);
    } catch (err) {
      log.warn({ module: "DB" }, `Vector index build failed: ${(err as Error).message}`);
    }
  }
  if (!hasWorkIdIndex) {
    log.info({ module: "DB" }, `Building BTree scalar index on workId for '${tableName}' (${rowCount} rows)...`);
    try {
      await table.createIndex("workId");
      log.info({ module: "DB" }, `Scalar index on workId built successfully on '${tableName}'`);
    } catch (err) {
      log.warn({ module: "DB" }, `Scalar index build failed: ${(err as Error).message}`);
    }
  }
}

/** Compact Lance fragments and clean old versions to reclaim disk space */
async function compactTable(table: Table, tableName: string): Promise<void> {
  try {
    const stats = await table.optimize({ cleanupOlderThan: new Date() });
    if (stats.compaction.filesRemoved > 0 || stats.prune.oldVersionsRemoved > 0) {
      log.info(
        { module: "DB" },
        `Compacted '${tableName}': ${stats.compaction.filesRemoved} files merged, ${stats.prune.oldVersionsRemoved} old versions pruned`,
      );
    }
  } catch (err) {
    log.warn({ module: "DB" }, `LanceDB compaction failed for '${tableName}': ${(err as Error).message}`);
  }
}

/**
 * Delete vectors whose work no longer exists. Every path deletes a work's vectors before its rows, so
 * this finds only what a failed deletion left (a rollback goes on when LanceDB refuses). LanceDB
 * filters natively on the indexed workId and returns only those vectors, where comparing the 120k
 * view ids in JS cost ~110-180 ms. The candidates are checked against SQLite again after the read: a
 * work's rows are written before its vectors, so one ingested meanwhile is not taken for deleted.
 */
async function sweepVectorsOfDeletedWorks(table: Table): Promise<void> {
  const stored = db
    .select({ id: works.id })
    .from(works)
    .all()
    .map((row) => row.id);
  const rows = workIdRowsSchema.parse(
    await table
      .query()
      .where(`NOT (${lanceInFilter("workId", stored)})`)
      .select(["workId"])
      .toArray(),
  );
  const candidates = [...new Set(rows.map((row) => row.workId))];
  if (candidates.length === 0) return;
  const gone: string[] = [];
  for (let i = 0; i < candidates.length; i += 900) {
    const batch = candidates.slice(i, i + 900);
    const present = new Set(
      db
        .select({ id: works.id })
        .from(works)
        .where(inArray(works.id, batch))
        .all()
        .map((row) => row.id),
    );
    gone.push(...batch.filter((id) => !present.has(id)));
  }
  const result = await cleanupLanceDbForWorks(gone);
  if (result.ok) log.info({ module: "DB" }, `Deleted vectors left by ${gone.length} deleted works`);
}

const workIdRowsSchema = z.array(z.object({ workId: z.string() }));
