import { readFileSync } from "node:fs";
import { sqlite, db, getLanceDb } from "@/DB/Client";
import { settings, works, retrievalViews } from "@/DB/Schema";
import { runtimeSettingsSchema } from "@/Types/Settings";
import { eq, count } from "drizzle-orm";

const DEFAULT_PRESET = "balanced";

export async function initializeDatabase(): Promise<void> {
  // 1. FTS5 virtual table (content-sync mode)
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS retrieval_views_fts USING fts5(
      content,
      tokenize='unicode61',
      content='retrieval_views',
      content_rowid='rowid'
    );
  `);

  // 2. FTS5 sync triggers
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_insert AFTER INSERT ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END;
  `);
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_delete AFTER DELETE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content)
        VALUES ('delete', old.rowid, old.content);
    END;
  `);
  sqlite.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_update AFTER UPDATE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content)
        VALUES ('delete', old.rowid, old.content);
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END;
  `);

  // 3. Default settings (if settings table is empty)
  const existing = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (existing === undefined) {
    const preset = loadPreset(DEFAULT_PRESET);
    db.insert(settings)
      .values({
        id: 1,
        payload: JSON.stringify(preset),
        reindexRequired: 0,
      })
      .run();
    console.log(`[DB] Seeded settings from preset: ${DEFAULT_PRESET}`);
  }

  // 4. Cross-store consistency: if SQLite has no works but LanceDB has embeddings,
  //    the stores are out of sync (e.g. DB was reset without clearing LanceDB).
  const lanceDb = await getLanceDb();
  const worksCount = db.select({ n: count() }).from(works).get()?.n ?? 0;
  const tableNames = await lanceDb.tableNames();

  if (worksCount === 0 && tableNames.includes("embeddings")) {
    await lanceDb.dropTable("embeddings");
    console.log("[DB] Dropped stale LanceDB embeddings table (SQLite was reset)");
  }

  // 4b. Incremental orphan cleanup: remove LanceDB rows with no matching SQLite retrieval_view
  if (worksCount > 0 && tableNames.includes("embeddings")) {
    await cleanupOrphanEmbeddings(lanceDb);
  }

  console.log("[DB] SQLite + LanceDB initialized");
}

/** Remove LanceDB embeddings whose viewId no longer exists in SQLite retrieval_views */
async function cleanupOrphanEmbeddings(lanceDb: Awaited<ReturnType<typeof getLanceDb>>): Promise<void> {
  const table = await lanceDb.openTable("embeddings");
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

  // Delete in batches to avoid overly long filter strings
  const BATCH_SIZE = 500;
  for (let i = 0; i < orphanIds.length; i += BATCH_SIZE) {
    const batch = orphanIds.slice(i, i + BATCH_SIZE);
    const inClause = batch.map((id) => `'${id}'`).join(", ");
    await table.delete(`id IN (${inClause})`);
  }

  console.log(`[DB] Cleaned ${orphanIds.length} orphan embeddings from LanceDB`);
}

/** Load a preset JSON file and validate against schema */
function loadPreset(presetName: string): unknown {
  const presetPath = `presets/${presetName}.json`;
  const raw: unknown = JSON.parse(readFileSync(presetPath, "utf-8"));
  return runtimeSettingsSchema.parse(raw);
}

// Allow direct execution: bun run src/db/seed.ts
if (import.meta.main) {
  await initializeDatabase();
}
