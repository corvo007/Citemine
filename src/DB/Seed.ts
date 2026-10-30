import { z } from "zod";
import { sqlite, db, getLanceDb } from "@/DB/Client";
import { settings, works, retrievalViews, libraries } from "@/DB/Schema";
import { storedSettingsSchema } from "@/Types/Settings";
import { DEFAULT_STORED_SETTINGS } from "@/Lib/DefaultSettings";
import { initActiveLibrary } from "@/Services/Library";
import { existsSync, unlinkSync } from "node:fs";
import { eq, count, inArray } from "drizzle-orm";
import { log } from "@/Lib/Logger";
import { getReadTableName, initFromDb } from "@/Lib/EmbeddingTableRouter";
import { Index } from "@lancedb/lancedb";
import { ensureEmbeddingProvenanceSchema } from "@/Services/Ingestion/EmbeddingProvenance";

/**
 * Initialize database: create tables, seed settings, ensure cross-store consistency.
 * No migration logic — internal dev phase, delete DB to rebuild.
 */
export async function initializeDatabase(): Promise<void> {
  // 1. Create all tables from Drizzle schema (idempotent via IF NOT EXISTS)
  createTables();
  ensureEmbeddingProvenanceSchema();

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
  cleanupOrphanWorks();
  recoverStalePendingWorks();

  log.info({ module: "DB" }, "SQLite + LanceDB initialized");

  // 7. Initialize embedding table router from DB (must run after settings exist)
  initFromDb();

  // 8. Set active library (must run after tables exist)
  initActiveLibrary();
}

// ─── Table creation ───

function createTables(): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS libraries (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      description TEXT,
      is_active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      last_accessed_at TEXT DEFAULT (datetime('now')),
      zotero_sync_version INTEGER,
      zotero_server_id TEXT
    )
  `);
  sqlite.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_libraries_single_active ON libraries(is_active) WHERE is_active = 1",
  );
  const libraryColumns = new Set(
    z
      .array(z.object({ name: z.string() }))
      .parse(sqlite.prepare("PRAGMA table_info(libraries)").all())
      .map((c) => c.name),
  );
  const addedLibraryColumns: Array<[name: string, type: string]> = [
    ["zotero_sync_version", "INTEGER"],
    ["zotero_server_id", "TEXT"],
    ["origin", "TEXT NOT NULL DEFAULT 'user'"],
  ];
  for (const [name, type] of addedLibraryColumns) {
    if (!libraryColumns.has(name)) sqlite.exec(`ALTER TABLE libraries ADD COLUMN ${name} ${type}`);
  }
  // Libraries created before the origin column existed: Deep Research named every one "DR: <question>".
  if (!libraryColumns.has("origin")) {
    sqlite.exec("UPDATE libraries SET origin = 'deep_research' WHERE display_name LIKE 'DR: %'");
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS works (
      id TEXT PRIMARY KEY,
      file_location TEXT NOT NULL,
      title TEXT,
      doi TEXT,
      authors TEXT,
      year INTEGER,
      journal TEXT,
      citation_count INTEGER,
      source_quality INTEGER,
      is_retracted INTEGER DEFAULT 0,
      pdf_url TEXT,
      content_hash TEXT,
      title_fingerprint TEXT,
      source_mode TEXT NOT NULL,
      embedding_status TEXT NOT NULL DEFAULT 'ready',
      zotero_item_key TEXT,
      abstract TEXT,
      s2_id TEXT,
      landing_page_url TEXT,
      publisher_domain TEXT,
      impact_factor REAL,
      sci_quartile TEXT,
      pmid TEXT,
      pmcid TEXT,
      arxiv_id TEXT,
      volume TEXT,
      issue TEXT,
      pages TEXT,
      paper_type TEXT,
      is_open_access INTEGER DEFAULT 0,
      language TEXT,
      publisher TEXT,
      primary_category TEXT,
      fulltext_source TEXT,
      acquisition_trace TEXT,
      sources TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_works_doi ON works(doi)");
  sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_works_hash ON works(content_hash)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_works_year ON works(year)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_works_citations ON works(citation_count)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_works_zotero_key ON works(zotero_item_key)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_works_title_fp ON works(title_fingerprint)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_works_embed_status ON works(embedding_status)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS library_works (
      library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
      work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
      added_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (library_id, work_id)
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_library_works_work ON library_works(work_id)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS evidence_objects (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
      object_type TEXT NOT NULL,
      page_num INTEGER,
      source_page INTEGER,
      caption TEXT,
      semantic_summary TEXT,
      raw_payload TEXT
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_eo_work ON evidence_objects(work_id)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_eo_type ON evidence_objects(object_type)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_eo_work_page ON evidence_objects(work_id, page_num)");
  try {
    sqlite.exec("ALTER TABLE evidence_objects ADD COLUMN source_page INTEGER");
  } catch {
    /* already exists */
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS retrieval_views (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL,
      object_id TEXT NOT NULL REFERENCES evidence_objects(id) ON DELETE CASCADE,
      object_type TEXT,
      view_type TEXT NOT NULL,
      page_num INTEGER,
      content TEXT NOT NULL,
      metadata TEXT
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_rv_object ON retrieval_views(object_id)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_rv_work ON retrieval_views(work_id)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_rv_type ON retrieval_views(view_type)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_rv_work_page ON retrieval_views(work_id, page_num)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS queries (
      id TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      title TEXT,
      search_mode TEXT NOT NULL,
      library_id TEXT NOT NULL DEFAULT 'default' REFERENCES libraries(id) ON DELETE CASCADE,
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
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_queries_status ON queries(status)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_queries_created ON queries(created_at)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_queries_library ON queries(library_id)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_queries_library_created ON queries(library_id, created_at DESC)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_queries_status_library ON queries(status, library_id)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS query_filters (
      query_id TEXT PRIMARY KEY REFERENCES queries(id) ON DELETE CASCADE,
      min_year INTEGER,
      max_year INTEGER,
      min_citation_count INTEGER,
      min_source_quality INTEGER,
      min_impact_factor REAL,
      max_sci_quartile TEXT,
      exclude_warned INTEGER DEFAULT 0,
      exclude_retracted INTEGER DEFAULT 0
    )
  `);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS contexts (
      query_id TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      work_id TEXT REFERENCES works(id) ON DELETE SET NULL,
      summary TEXT NOT NULL,
      score INTEGER NOT NULL,
      source_text TEXT,
      doc_title TEXT,
      doc_authors TEXT,
      doc_year INTEGER,
      doc_journal TEXT,
      doc_doi TEXT,
      doc_citation TEXT,
      doc_source_quality INTEGER,
      doc_citation_count INTEGER,
      doc_is_retracted INTEGER,
      full_text_available INTEGER NOT NULL DEFAULT 1,
      object_type TEXT,
      page_num INTEGER,
      rank INTEGER,
      rrf_score REAL,
      rerank_score REAL,
      strategy TEXT,
      extraction_issue TEXT,
      section TEXT,
      PRIMARY KEY (query_id, id)
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_contexts_query_rank ON contexts(query_id, rank)");
  // Additive columns for existing DBs
  for (const col of [
    "work_id TEXT",
    "page_num INTEGER",
    "rrf_score REAL",
    "rerank_score REAL",
    "strategy TEXT",
    "extraction_issue TEXT",
    "section TEXT",
  ]) {
    try {
      sqlite.exec(`ALTER TABLE contexts ADD COLUMN ${col}`);
    } catch {
      /* already exists */
    }
  }
  try {
    sqlite.exec("ALTER TABLE queries ADD COLUMN library_scope TEXT NOT NULL DEFAULT 'library'");
  } catch {
    /* already exists */
  }
  try {
    sqlite.exec("ALTER TABLE queries ADD COLUMN title TEXT");
  } catch {
    /* already exists */
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query_id TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
      context_id TEXT NOT NULL,
      media_index INTEGER NOT NULL,
      media_type TEXT NOT NULL,
      file_path TEXT,
      table_markdown TEXT,
      description TEXT,
      page_num INTEGER
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_media_query ON media(query_id, context_id)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS journal_quality_cache (
      journal_name TEXT PRIMARY KEY,
      quality_tier INTEGER NOT NULL,
      impact_factor REAL,
      sci_quartile TEXT,
      sci_up_zone TEXT,
      is_warned INTEGER DEFAULT 0,
      source TEXT NOT NULL,
      raw_data TEXT,
      fetched_at TEXT DEFAULT (datetime('now'))
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_jqc_tier ON journal_quality_cache(quality_tier)");
  sqlite.exec(
    "CREATE INDEX IF NOT EXISTS idx_jqc_journal_fetched ON journal_quality_cache(journal_name, fetched_at DESC)",
  );

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS dr_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query_id TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_dr_events_query_seq ON dr_events(query_id, seq)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS followups (
      id TEXT PRIMARY KEY,
      query_id TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      question TEXT NOT NULL,
      quote TEXT,
      answer TEXT NOT NULL DEFAULT '',
      evidence TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'running',
      error TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_followups_query_seq ON followups(query_id, seq)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS paper_references (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
      ref_index INTEGER,
      cited_doi TEXT,
      cited_s2_id TEXT,
      cited_title TEXT NOT NULL,
      cited_authors TEXT,
      cited_year INTEGER,
      cited_journal TEXT,
      source TEXT NOT NULL,
      fetched_at TEXT DEFAULT (datetime('now'))
    )
  `);
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_refs_work ON paper_references(work_id)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_refs_cited_doi ON paper_references(cited_doi)");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_refs_cited_s2 ON paper_references(cited_s2_id)");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      payload TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 0,
      reindex_required INTEGER DEFAULT 0,
      embedded_with_model TEXT,
      embedded_with_dimensions INTEGER,
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  const settingsColumns = new Set(
    z
      .array(z.object({ name: z.string() }))
      .parse(sqlite.prepare("PRAGMA table_info(settings)").all())
      .map((c) => c.name),
  );
  const addedSettingsColumns: Array<[name: string, type: string]> = [
    ["embedded_with_model", "TEXT"],
    ["embedded_with_dimensions", "INTEGER"],
    ["active_embedding_table", "TEXT DEFAULT 'embeddings'"],
    ["reindex_checkpoint", "TEXT"],
    ["applied_env", "TEXT"],
  ];
  for (const [name, type] of addedSettingsColumns) {
    if (!settingsColumns.has(name)) sqlite.exec(`ALTER TABLE settings ADD COLUMN ${name} ${type}`);
  }

  // Drop legacy presets table if it exists (presets now live as files at ${DATA_DIR}/presets/)
  sqlite.exec(`DROP TABLE IF EXISTS presets`);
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
    db.insert(libraries).values({ id: "default", displayName: "Default", isActive: 1 }).run();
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
    // Apply legacy migration (old llm.deepResearch.coordinator → llmRoleAssignments)
    // Must run BEFORE schema parse — otherwise Zod strips the old `llm` key silently
    const raw = JSON.parse(existing.payload) as Record<string, unknown>;
    let migrated = false;
    if (raw.llm != null && raw.llmRoleAssignments == null) {
      const llm = raw.llm as Record<string, unknown>;
      const providers = (raw.llmProviders ?? []) as Array<{ models: Array<{ id: string; model: string }> }>;
      const findModelId = (role: unknown): string => {
        const r = role as { model?: string } | undefined;
        if (r?.model == null || r.model === "unconfigured") return "";
        for (const p of providers) {
          const m = p.models.find((m) => m.model === r.model);
          if (m != null) return m.id;
        }
        return "";
      };
      const dr = (llm.deepResearch ?? {}) as Record<string, unknown>;
      raw.llmRoleAssignments = {
        defaultModelId: "",
        planner: findModelId(llm.planner),
        answer: findModelId(llm.answer),
        summarizer: findModelId(llm.summarizer),
        deepResearch: {
          coordinator: findModelId(dr.coordinator),
          researcher: findModelId(dr.researcher),
          evaluator: findModelId(dr.evaluator),
          writer: findModelId(dr.writer),
        },
      };
      delete raw.llm;
      migrated = true;
      log.warn({ module: "DB" }, "Migrated legacy llm.deepResearch settings → llmRoleAssignments");
    }

    // Validate existing payload — re-seed if corrupted
    try {
      const parsed = storedSettingsSchema.parse(raw);
      if (migrated) {
        db.update(settings)
          .set({ payload: JSON.stringify(parsed), updatedAt: new Date().toISOString() })
          .where(eq(settings.id, 1))
          .run();
        log.info({ module: "DB" }, "Persisted legacy migration to DB");
      }
    } catch (err) {
      log.warn({ module: "DB" }, `Settings payload invalid, re-seeding: ${(err as Error).message}`);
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

/** Delete works not tagged to any library (orphaned after deleteLibrary or removePaperFromLibrary) */
function cleanupOrphanWorks(): void {
  const result = sqlite
    .prepare("DELETE FROM works WHERE NOT EXISTS (SELECT 1 FROM library_works WHERE library_works.work_id = works.id)")
    .run();
  if (result.changes > 0) {
    log.info({ module: "DB" }, `Cleaned ${result.changes} orphan works (no library tags)`);
  }
}

/** Clean up works stuck in "pending" embedding status from a crashed session */
function recoverStalePendingWorks(): void {
  const pendingWorks = db
    .select({ id: works.id, fileLocation: works.fileLocation })
    .from(works)
    .where(eq(works.embeddingStatus, "pending"))
    .all();

  if (pendingWorks.length === 0) return;

  // CASCADE on works handles evidenceObjects → retrievalViews
  db.delete(works)
    .where(
      inArray(
        works.id,
        pendingWorks.map((w) => w.id),
      ),
    )
    .run();

  for (const work of pendingWorks) {
    try {
      if (existsSync(work.fileLocation)) unlinkSync(work.fileLocation);
    } catch {
      /* best-effort */
    }
  }

  log.info({ module: "DB" }, `Cleaned ${pendingWorks.length} stale pending works`);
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
