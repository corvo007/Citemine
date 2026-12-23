import { sqlite, db, getLanceDb, invalidateLanceTableCache, DATA_DIR } from "@/DB/Client";
import { settings, works, libraries } from "@/DB/Schema";
import { storedSettingsSchema } from "@/Types/Settings";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { SCHEMA_STATEMENTS } from "@/DB/SchemaSql";
import { createQueryHistoryFts } from "@/DB/QueryHistoryFts";
import { eq, count, inArray } from "drizzle-orm";
import { log } from "@/Lib/Logger";
import { getReadTableName, initFromDb } from "@/Lib/Vector/EmbeddingTableRouter";
import type { Table } from "@lancedb/lancedb";
import { z } from "zod";
import {
  acquireIndexBuildLock,
  cleanupLanceDbForWorks,
  ensureMissingTableIndexes,
  releaseIndexBuildLock,
  withLanceWriteLock,
} from "@/Services/Ingestion/EmbeddingWriter";
import { lanceInFilter } from "@/Lib/Vector/LanceFilter";
import { maintainWorksAtStartup, repairMissingVectors } from "@/Services/Ingestion/WorkMaintenance";
import { bringSchemaUpToDate } from "@/DB/MigrationRunner";
import { pruneFinishedCheckpoints } from "@/Services/Query/DeepResearch/RunEvidenceRepository";

/**
 * Initialize database: create or migrate tables, seed settings, ensure cross-store consistency.
 * Tables come from Schema.ts; an existing database reaches the latest schema version through
 * DB/Migrations.ts, which stays empty until release (docs/plans/2026-10-31-schema-single-source.md §6).
 */
export async function initializeDatabase(): Promise<void> {
  // 1–2. Tables from Drizzle schema plus FTS5 tables and triggers (idempotent via IF NOT EXISTS)
  bringSchemaUpToDate(() => {
    createTables();
    createFts5();
    createQueryHistoryFts();
  });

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
  pruneDrCheckpoints();

  log.info({ module: "DB" }, "SQLite + LanceDB initialized");
}

/** Finished runs keep their checkpoint this long, for writing replays of recent runs (11-23, user). */
const FINISHED_CHECKPOINT_DAYS = 7;

function pruneDrCheckpoints(): void {
  const removed = pruneFinishedCheckpoints(FINISHED_CHECKPOINT_DAYS);
  if (removed > 0) {
    log.info(
      { module: "DB" },
      `Removed ${removed} checkpoints of DR runs finished over ${FINISHED_CHECKPOINT_DAYS} days ago`,
    );
  }
}

// ─── Table creation ───

function createTables(): void {
  for (const statement of SCHEMA_STATEMENTS) sqlite.exec(statement);
}

// ─── FTS5 ───

const triggerSqlRowSchema = z.object({ sql: z.string().nullable() }).optional();

const RV_FTS_UPDATE_TRIGGER_SQL = `
  CREATE TRIGGER IF NOT EXISTS rv_fts_update AFTER UPDATE OF content ON retrieval_views
  WHEN old.content IS NOT new.content BEGIN
    INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
  END
`;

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
  const existingUpdateTrigger = triggerSqlRowSchema.parse(
    sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'rv_fts_update'").get(),
  );
  if (existingUpdateTrigger == null) {
    sqlite.exec(RV_FTS_UPDATE_TRIGGER_SQL);
  } else {
    const triggerSql = existingUpdateTrigger.sql ?? "";
    const isScopedToContent =
      /AFTER\s+UPDATE\s+OF\s+content\b/i.test(triggerSql) &&
      /WHEN\s+old\.content\s+IS\s+NOT\s+new\.content\b/i.test(triggerSql);
    if (!isScopedToContent) {
      sqlite.transaction(() => {
        sqlite.exec("DROP TRIGGER IF EXISTS rv_fts_update");
        sqlite.exec(RV_FTS_UPDATE_TRIGGER_SQL);
      })();
      log.info({ module: "DB" }, "Replaced rv_fts_update trigger to fire only when retrieval_views.content changes");
    }
  }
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
    const staleTables = tableNames.filter((t) => t === "embeddings" || t === "embeddings_shadow");
    if (staleTables.length > 0) {
      await withLanceWriteLock(async () => {
        const currentNames = await lanceDb.tableNames();
        for (const tbl of staleTables) {
          if (!currentNames.includes(tbl)) continue;
          await lanceDb.dropTable(tbl);
          invalidateLanceTableCache(tbl);
          log.info({ module: "DB" }, `Dropped stale LanceDB table '${tbl}' (SQLite was reset)`);
        }
      });
    }
  }

  // Active table only (shadow table is mid-backfill during reindex)
  if (worksCount > 0 && tableNames.includes(activeTable)) {
    await sweepVectorsOfDeletedWorks(await lanceDb.openTable(activeTable));
    // A fresh handle: the sweep deletes through another one.
    const table = await lanceDb.openTable(activeTable);
    if (acquireIndexBuildLock()) {
      try {
        await ensureMissingTableIndexes(table, activeTable, "DB");
      } finally {
        releaseIndexBuildLock();
      }
    }
    await compactTable(activeTable);
  }
  if (worksCount > 0) {
    await repairMissingVectors().catch((err) =>
      log.warn({ module: "DB" }, `Missing-vector consistency repair failed: ${(err as Error).message}`),
    );
  }
}

/** Compact Lance fragments and clean old versions to reclaim disk space */
async function compactTable(tableName: string): Promise<void> {
  try {
    await withLanceWriteLock(
      async () => {
        const lanceDb = await getLanceDb();
        const tableNames = await lanceDb.tableNames();
        if (!tableNames.includes(tableName)) return;
        const table = await lanceDb.openTable(tableName);
        const stats = await table.optimize({ cleanupOlderThan: new Date() });
        invalidateLanceTableCache(tableName);
        if (stats.compaction.filesRemoved > 0 || stats.prune.oldVersionsRemoved > 0) {
          log.info(
            { module: "DB" },
            `Compacted '${tableName}': ${stats.compaction.filesRemoved} files merged, ${stats.prune.oldVersionsRemoved} old versions pruned`,
          );
        }
      },
      { timeoutMs: 60_000 },
    );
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
