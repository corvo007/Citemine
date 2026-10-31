import { sqlite, db, getLanceDb, DATA_DIR } from "@/DB/Client";
import { settings, works, retrievalViews, libraries } from "@/DB/Schema";
import { storedSettingsSchema } from "@/Types/Settings";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { SCHEMA_STATEMENTS } from "@/DB/SchemaSql";
import { eq, count } from "drizzle-orm";
import { log } from "@/Lib/Logger";
import { getReadTableName, initFromDb } from "@/Lib/EmbeddingTableRouter";
import { Index } from "@lancedb/lancedb";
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

  // 3. Seed default library
  seedDefaultLibrary();

  // 4. Seed settings from DEFAULT_STORED_SETTINGS (if empty)
  seedSettings();

  // Defer cross-store maintenance until after the server is ready.
  const consistencyTimer = setTimeout(() => {
    ensureCrossStoreConsistency().catch((err) =>
      log.warn({ module: "DB" }, `Cross-store consistency check failed: ${(err as Error).message}`),
    );
  }, 5_000);
  consistencyTimer.unref();
  maintainWorksAtStartup();

  log.info({ module: "DB" }, "SQLite + LanceDB initialized");

  // 7. Initialize embedding table router from DB (must run after settings exist)
  initFromDb();
}

// ─── Table creation ───

function createTables(): void {
  for (const statement of SCHEMA_STATEMENTS) sqlite.exec(statement);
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

  // Incremental orphan cleanup on the active table only (shadow table is mid-backfill during reindex)
  if (worksCount > 0 && tableNames.includes(activeTable)) {
    await cleanupOrphanEmbeddings(lanceDb, activeTable);
    await ensureVectorIndex(lanceDb, activeTable);
    await ensureScalarIndex(lanceDb, activeTable);
    await compactTable(lanceDb, activeTable);
  }
}

/** Build HNSW-SQ vector index if the table has none */
async function ensureVectorIndex(lanceDb: Awaited<ReturnType<typeof getLanceDb>>, tableName: string): Promise<void> {
  const table = await lanceDb.openTable(tableName);
  const indices = await table.listIndices();
  const hasVectorIndex = indices.some((idx) => idx.columns.includes("vector"));
  if (hasVectorIndex) return;

  const rowCount = await table.countRows();
  if (rowCount < 256) return;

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

/** Compact Lance fragments and clean old versions to reclaim disk space */
async function compactTable(lanceDb: Awaited<ReturnType<typeof getLanceDb>>, tableName: string): Promise<void> {
  try {
    const table = await lanceDb.openTable(tableName);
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

/** Build BTree scalar index on workId for efficient pre-filter in ANN search */
async function ensureScalarIndex(lanceDb: Awaited<ReturnType<typeof getLanceDb>>, tableName: string): Promise<void> {
  const table = await lanceDb.openTable(tableName);
  const indices = await table.listIndices();
  if (indices.some((idx) => idx.columns.includes("workId"))) return;

  const rowCount = await table.countRows();
  if (rowCount < 256) return;

  log.info({ module: "DB" }, `Building BTree scalar index on workId for '${tableName}' (${rowCount} rows)...`);
  try {
    await table.createIndex("workId");
    log.info({ module: "DB" }, `Scalar index on workId built successfully on '${tableName}'`);
  } catch (err) {
    log.warn({ module: "DB" }, `Scalar index build failed: ${(err as Error).message}`);
  }
}

/** Remove LanceDB embeddings whose viewId no longer exists in SQLite retrieval_views */
async function cleanupOrphanEmbeddings(
  lanceDb: Awaited<ReturnType<typeof getLanceDb>>,
  tableName: string,
): Promise<void> {
  const table = await lanceDb.openTable(tableName);
  const lanceRows = (await table.query().select(["id"]).toArray()) as Array<{ id: string }>;
  if (lanceRows.length === 0) return;

  const lanceIds = new Set(lanceRows.map((r) => r.id));
  const sqliteRows = db.select({ id: retrievalViews.id }).from(retrievalViews).all();
  const sqliteIds = new Set(sqliteRows.map((r) => r.id));

  const orphanIds: string[] = [];
  for (const id of lanceIds) {
    if (!sqliteIds.has(id)) orphanIds.push(id);
  }
  if (orphanIds.length === 0) return;

  const BATCH_SIZE = 500;
  for (let i = 0; i < orphanIds.length; i += BATCH_SIZE) {
    const safe = orphanIds.slice(i, i + BATCH_SIZE).filter((id) => /^[\w-]+$/.test(id));
    if (safe.length === 0) continue;
    const inClause = safe.map((id) => `'${id}'`).join(", ");
    await table.delete(`id IN (${inClause})`);
  }

  log.info({ module: "DB" }, `Cleaned ${orphanIds.length} orphan embeddings from LanceDB`);
}

// Allow direct execution (tsx src/DB/Seed.ts) — dev/admin DB seeding.
// No top-level await: SEA's CJS bundle forbids it.
if (import.meta.main) {
  void initializeDatabase().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
