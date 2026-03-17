import { sqlite, db, getLanceDb } from "@/DB/Client";
import { settings, presets, works, retrievalViews, evidenceObjects, libraries } from "@/DB/Schema";
import { loadAndMergePreset } from "@/Lib/PresetLoader";
import { runtimeSettingsSchema } from "@/Types/Settings";
import { initActiveLibrary } from "@/Services/Library";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { eq, count } from "drizzle-orm";

const DEFAULT_PRESET = "balanced";

export async function initializeDatabase(): Promise<void> {
  // 0. Libraries table + multi-library migration (idempotent)
  migrateMultiLibrary();

  // 0b. Zotero item key column (idempotent)
  migrateZoteroItemKey();

  // 0c. Zotero sync version column on libraries (idempotent)
  migrateZoteroSyncVersion();

  // 0d. Settings version column for optimistic locking (idempotent)
  migrateSettingsVersion();

  // 0e. Embedding status column on works (idempotent)
  migrateEmbeddingStatus();

  // 0f. Active library column (replaces currentLibrary in settings payload)
  migrateActiveLibrary();

  // 0g. Title fingerprint column for cross-source dedup (idempotent)
  if (!columnExists("works", "title_fingerprint")) {
    sqlite.exec("ALTER TABLE works ADD COLUMN title_fingerprint TEXT");
    sqlite.exec("CREATE INDEX IF NOT EXISTS idx_works_title_fp ON works(title_fingerprint, library_id)");
    console.log("[DB] Added title_fingerprint to works");
  }

  // 0g. contexts table: object_type + rank columns
  migrateContextObjectType();
  migrateContextRank();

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

  // 2b. Presets table (Drizzle doesn't auto-create for existing DBs)
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS presets (
      name TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // 3. Default settings (if settings table is empty)
  const existing = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (existing === undefined) {
    const preset = loadAndMergePreset(DEFAULT_PRESET);
    db.insert(settings)
      .values({
        id: 1,
        payload: JSON.stringify(preset),
        reindexRequired: 0,
      })
      .run();
    console.log(`[DB] Seeded settings from preset: ${DEFAULT_PRESET}`);
  } else {
    // Validate existing payload is parseable — re-seed if corrupted/incompatible
    try {
      runtimeSettingsSchema.parse(JSON.parse(existing.payload));
    } catch (err) {
      console.warn(`[DB] Settings payload invalid, re-seeding: ${(err as Error).message}`);
      // Backup corrupt payload for diagnosis before overwriting
      const backupPath = `data/settings-backup-${Date.now()}.json`;
      try {
        writeFileSync(backupPath, existing.payload, "utf-8");
        console.warn(`[DB] Corrupt payload backed up to ${backupPath}`);
      } catch {
        /* backup is best-effort */
      }
      const preset = loadAndMergePreset(DEFAULT_PRESET);
      db.update(settings)
        .set({ payload: JSON.stringify(preset), updatedAt: new Date().toISOString() })
        .where(eq(settings.id, 1))
        .run();
    }
  }

  // 3b. Seed presets from files into DB (if presets table is empty)
  const presetCount = db.select({ n: count() }).from(presets).get()?.n ?? 0;
  if (presetCount === 0 && existsSync("presets")) {
    const presetFiles = readdirSync("presets").filter(
      (f) => f.endsWith(".json") && !["providers.json", "defaults.json"].includes(f),
    );
    for (const file of presetFiles) {
      const name = file.replace(".json", "");
      const payload = readFileSync(`presets/${file}`, "utf-8");
      db.insert(presets).values({ name, payload }).run();
    }
    console.log(`[DB] Seeded ${presetFiles.length} presets`);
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

  // 4b. Recover stale "pending" works BEFORE orphan cleanup (so their LanceDB rows get caught)
  recoverStalePendingWorks();

  // 4c. Incremental orphan cleanup: remove LanceDB rows with no matching SQLite retrieval_view
  if (worksCount > 0 && tableNames.includes("embeddings")) {
    await cleanupOrphanEmbeddings(lanceDb);
    await migrateLanceDbLibraryId(lanceDb);
  }

  console.log("[DB] SQLite + LanceDB initialized");

  // Must run after all migrations complete (reads is_active from libraries table)
  initActiveLibrary();
}

/** Clean up works stuck in "pending" embedding status from a crashed session */
function recoverStalePendingWorks(): void {
  const pendingWorks = db
    .select({ id: works.id, fileLocation: works.fileLocation })
    .from(works)
    .where(eq(works.embeddingStatus, "pending"))
    .all();

  if (pendingWorks.length === 0) return;

  for (const work of pendingWorks) {
    db.delete(retrievalViews).where(eq(retrievalViews.workId, work.id)).run();
    db.delete(evidenceObjects).where(eq(evidenceObjects.workId, work.id)).run();
    db.delete(works).where(eq(works.id, work.id)).run();

    // Clean up the PDF file on disk
    try {
      if (existsSync(work.fileLocation)) unlinkSync(work.fileLocation);
    } catch {
      /* best-effort */
    }
  }

  console.log(`[DB] Cleaned ${pendingWorks.length} stale pending works (embedding incomplete from last run)`);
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
    const safe = orphanIds.slice(i, i + BATCH_SIZE).filter((id) => /^[\w-]+$/.test(id));
    if (safe.length === 0) continue;
    const inClause = safe.map((id) => `'${id}'`).join(", ");
    await table.delete(`id IN (${inClause})`);
  }

  console.log(`[DB] Cleaned ${orphanIds.length} orphan embeddings from LanceDB`);
}

// Allow direct execution: bun run src/db/seed.ts
if (import.meta.main) {
  await initializeDatabase();
}

// ─── Multi-library migration (idempotent) ───

function migrateMultiLibrary(): void {
  // 1. Create libraries table
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS libraries (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      description TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      last_accessed_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // 1b. Add is_active column (must exist before any Drizzle query on libraries)
  if (!columnExists("libraries", "is_active")) {
    sqlite.exec("ALTER TABLE libraries ADD COLUMN is_active INTEGER NOT NULL DEFAULT 0");
    console.log("[DB] Added is_active to libraries");
  }

  // 2. Insert default library (if not exists)
  const defaultLib = db.select().from(libraries).where(eq(libraries.id, "default")).get();
  if (defaultLib == null) {
    db.insert(libraries).values({ id: "default", displayName: "Default" }).run();
    console.log("[DB] Created default library");
  }

  // 3. Add library_id columns (if not exists)
  if (!columnExists("works", "library_id")) {
    sqlite.exec(`ALTER TABLE works ADD COLUMN library_id TEXT NOT NULL DEFAULT 'default'`);
    console.log("[DB] Added library_id to works");
  }
  if (!columnExists("queries", "library_id")) {
    sqlite.exec(`ALTER TABLE queries ADD COLUMN library_id TEXT NOT NULL DEFAULT 'default'`);
    console.log("[DB] Added library_id to queries");
  }

  // 4. Create indexes (idempotent via IF NOT EXISTS)
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_works_library ON works(library_id)`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_queries_library ON queries(library_id)`);

  // 5. Replace old global unique indexes with compound (doi+library, hash+library)
  //    SQLite DROP INDEX doesn't support IF EXISTS — use try/catch for idempotency
  try {
    sqlite.exec(`DROP INDEX idx_works_doi`);
  } catch {
    /* already dropped or never existed */
  }
  try {
    sqlite.exec(`DROP INDEX idx_works_hash`);
  } catch {
    /* already dropped or never existed */
  }
  sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_works_doi_library ON works(doi, library_id)`);
  sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_works_hash_library ON works(content_hash, library_id)`);
}

function migrateZoteroItemKey(): void {
  if (!columnExists("works", "zotero_item_key")) {
    sqlite.exec("ALTER TABLE works ADD COLUMN zotero_item_key TEXT");
    console.log("[DB] Added zotero_item_key to works");
  }
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_works_zotero_key ON works(zotero_item_key)");
}

function migrateZoteroSyncVersion(): void {
  if (!columnExists("libraries", "zotero_sync_version")) {
    sqlite.exec("ALTER TABLE libraries ADD COLUMN zotero_sync_version INTEGER");
    console.log("[DB] Added zotero_sync_version to libraries");
  }
}

function migrateSettingsVersion(): void {
  if (!columnExists("settings", "version")) {
    sqlite.exec("ALTER TABLE settings ADD COLUMN version INTEGER NOT NULL DEFAULT 0");
    console.log("[DB] Added version column to settings");
  }
}

function migrateEmbeddingStatus(): void {
  if (!columnExists("works", "embedding_status")) {
    // Existing works have embeddings → mark as 'ready'
    sqlite.exec("ALTER TABLE works ADD COLUMN embedding_status TEXT NOT NULL DEFAULT 'ready'");
    console.log("[DB] Added embedding_status to works (default='ready')");
  }
}

/** Migrate currentLibrary from settings payload → is_active column on libraries */
function migrateActiveLibrary(): void {
  // is_active column already added in migrateMultiLibrary step 1b

  // Partial unique index: enforces at most one is_active=1 row at DB level.
  // SQLite partial indexes use WHERE clause — only rows with is_active=1 enter the index.
  sqlite.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_libraries_single_active ON libraries(is_active) WHERE is_active = 1",
  );

  // First-time upgrade: read currentLibrary from settings, set is_active=1
  const anyActive = sqlite.prepare("SELECT 1 FROM libraries WHERE is_active = 1 LIMIT 1").get();
  if (anyActive == null) {
    let targetId = "default";
    const row = db.select({ payload: settings.payload }).from(settings).where(eq(settings.id, 1)).get();
    if (row != null) {
      try {
        const parsed = JSON.parse(row.payload) as { currentLibrary?: string };
        if (parsed.currentLibrary != null && parsed.currentLibrary.length > 0) {
          targetId = parsed.currentLibrary;
        }
      } catch {
        // malformed JSON — fall back to 'default'
      }
    }

    // Verify target library exists; fall back to 'default' if not
    const targetExists = sqlite.prepare("SELECT 1 FROM libraries WHERE id = ?").get(targetId);
    if (targetExists == null) {
      console.warn(`[DB] Active library "${targetId}" not found, falling back to default`);
      targetId = "default";
    }

    sqlite.prepare("UPDATE libraries SET is_active = 1 WHERE id = ?").run(targetId);
    console.log(`[DB] Set active library: ${targetId}`);

    // Strip currentLibrary from settings payload
    if (row != null) {
      try {
        const parsed = JSON.parse(row.payload) as Record<string, unknown>;
        delete parsed.currentLibrary;
        db.update(settings)
          .set({ payload: JSON.stringify(parsed) })
          .where(eq(settings.id, 1))
          .run();
        console.log("[DB] Removed currentLibrary from settings payload");
      } catch {
        // non-critical
      }
    }
  }
}

function migrateContextObjectType(): void {
  if (!columnExists("contexts", "object_type")) {
    sqlite.exec("ALTER TABLE contexts ADD COLUMN object_type TEXT");
    console.log("[DB] Added object_type to contexts");
  }
}

function migrateContextRank(): void {
  if (!columnExists("contexts", "rank")) {
    sqlite.exec("ALTER TABLE contexts ADD COLUMN rank INTEGER");
    console.log("[DB] Added rank to contexts");
  }
}

function columnExists(table: string, column: string): boolean {
  const info = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return info.some((col) => col.name === column);
}

/** Backfill libraryId on LanceDB embeddings for existing records */
async function migrateLanceDbLibraryId(lanceDb: Awaited<ReturnType<typeof getLanceDb>>): Promise<void> {
  const table = await lanceDb.openTable("embeddings");

  // Check if libraryId field already exists
  try {
    await table.query().select(["libraryId"]).limit(1).toArray();
    return; // Field exists — no migration needed
  } catch {
    // Field doesn't exist in schema — add it
  }

  await table.addColumns([{ name: "libraryId", valueSql: "'default'" }]);
  console.log("[DB] Added libraryId column to LanceDB embeddings (default='default')");
}
