import { sqlite, db, getLanceDb } from "@/db/client";
import { settings } from "@/db/schema";
import { PRESETS } from "@/types/settings";
import { eq } from "drizzle-orm";

export async function initializeDatabase(): Promise<void> {
  // 1. Push Drizzle schema (creates tables + indexes)
  //    For development, we use drizzle-kit push via CLI.
  //    Here we handle what Drizzle can't: FTS5 + triggers + seed data.

  // 2. FTS5 virtual table (content-sync mode)
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS retrieval_views_fts USING fts5(
      content,
      tokenize='unicode61',
      content='retrieval_views',
      content_rowid='rowid'
    );
  `);

  // 3. FTS5 sync triggers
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

  // 4. Default settings (if settings table is empty)
  const existing = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (existing === undefined) {
    db.insert(settings).values({
      id: 1,
      payload: JSON.stringify(PRESETS.balanced),
      reindexRequired: 0,
    }).run();
  }

  // 5. Initialize LanceDB (validate connection)
  await getLanceDb();
  console.log("[DB] SQLite + LanceDB initialized");
}

// Allow direct execution: bun run src/db/seed.ts
if (import.meta.main) {
  await initializeDatabase();
}
