/**
 * Bun 1.3.12 — test the two remaining blockers for CiteMine migration:
 *   1. drizzle + bun:sqlite (replacing better-sqlite3)
 *   2. Bun.WebView (replacing Patchright)
 *
 * Run: bun scripts/test-bun-blockers.ts
 */

import { existsSync, mkdirSync, unlinkSync, rmSync } from "fs";
import path from "path";

const TMP = path.join(process.env.TEMP ?? "/tmp", "bun-blocker-test");
if (existsSync(TMP)) rmSync(TMP, { recursive: true });
mkdirSync(TMP, { recursive: true });

interface TestResult {
  name: string;
  status: "PASS" | "FAIL";
  timeMs: number;
  detail: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<string>): Promise<void> {
  const t0 = performance.now();
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", timeMs: performance.now() - t0, detail });
    console.log(`  [OK] ${name}`);
  } catch (err: any) {
    const msg = err?.message?.slice(0, 500) ?? String(err);
    results.push({ name, status: "FAIL", timeMs: performance.now() - t0, detail: msg });
    console.log(`  [XX] ${name}: ${msg}`);
  }
}

// ═══════════════════════════════════════════════════════════════════
//  BLOCKER 1: drizzle + bun:sqlite
//  CiteMine uses: PRAGMAs, FTS5, raw sqlite.prepare(), Drizzle ORM,
//  transactions, complex JOINs, triggers, content-sync FTS
// ═══════════════════════════════════════════════════════════════════

console.log("\n── Blocker 1: drizzle + bun:sqlite ──────────────────────────");

// @ts-ignore — bun:sqlite only in Bun
const { Database: BunDatabase } = await import("bun:sqlite");

const dbPath = path.join(TMP, "test.db");
const raw = new BunDatabase(dbPath);

// 1a. PRAGMAs (CiteMine sets 7 PRAGMAs on init)
await runTest("PRAGMA WAL + foreign_keys + busy_timeout", async () => {
  raw.exec("PRAGMA journal_mode = WAL");
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec("PRAGMA busy_timeout = 5000");
  raw.exec("PRAGMA synchronous = NORMAL");
  raw.exec("PRAGMA cache_size = -64000");
  raw.exec("PRAGMA temp_store = MEMORY");
  raw.exec("PRAGMA wal_autocheckpoint = 1000");
  const jm = raw.query("PRAGMA journal_mode").get() as any;
  const fk = raw.query("PRAGMA foreign_keys").get() as any;
  return `journal_mode=${jm.journal_mode}, foreign_keys=${fk.foreign_keys}`;
});

// 1b. Schema creation (simplified CiteMine tables)
await runTest("CREATE TABLE + FK CASCADE + indexes", async () => {
  raw.exec(`
    CREATE TABLE IF NOT EXISTS libraries (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  raw.exec(`
    CREATE TABLE IF NOT EXISTS works (
      id TEXT PRIMARY KEY,
      library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      authors TEXT,
      year INTEGER,
      doi TEXT,
      source_mode TEXT DEFAULT 'local',
      language TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  raw.exec(`
    CREATE TABLE IF NOT EXISTS retrieval_views (
      id TEXT PRIMARY KEY,
      object_id TEXT NOT NULL,
      work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
      object_type TEXT NOT NULL,
      view_type TEXT NOT NULL DEFAULT 'chunk',
      content TEXT NOT NULL,
      page_num INTEGER,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  raw.exec("CREATE INDEX IF NOT EXISTS idx_works_library ON works(library_id)");
  raw.exec("CREATE INDEX IF NOT EXISTS idx_rv_work ON retrieval_views(work_id)");
  return "3 tables + 2 indexes created";
});

// 1c. FTS5 with content-sync (exact CiteMine pattern)
await runTest("FTS5 content-sync + triggers", async () => {
  raw.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS retrieval_views_fts USING fts5(
      content, tokenize='unicode61', content='retrieval_views', content_rowid='rowid'
    )
  `);
  raw.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_insert AFTER INSERT ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END
  `);
  raw.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_delete AFTER DELETE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    END
  `);
  raw.exec(`
    CREATE TRIGGER IF NOT EXISTS rv_fts_update AFTER UPDATE ON retrieval_views BEGIN
      INSERT INTO retrieval_views_fts(retrieval_views_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
      INSERT INTO retrieval_views_fts(rowid, content) VALUES (new.rowid, new.content);
    END
  `);
  return "FTS5 virtual table + 3 triggers created";
});

// 1d. Insert data + FTS auto-sync via triggers
await runTest("INSERT + FTS trigger auto-sync", async () => {
  raw.exec("INSERT INTO libraries VALUES ('lib1', 'Test Library', 1, datetime('now'))");
  const insertWork = raw.prepare("INSERT INTO works (id, library_id, title, authors, year, doi, language) VALUES (?,?,?,?,?,?,?)");
  insertWork.run("w1", "lib1", "GLP-1 receptor agonists in diabetes", "Smith J, Wang L", 2024, "10.1234/test1", "en");
  insertWork.run("w2", "lib1", "Metformin combination therapy outcomes", "Chen X, Li Y", 2023, "10.1234/test2", "en");
  insertWork.run("w3", "lib1", "GLP-1受体激动剂的临床应用进展", "张三, 李四", 2024, "10.1234/test3", "zh");

  const insertRv = raw.prepare("INSERT INTO retrieval_views (id, object_id, work_id, object_type, view_type, content) VALUES (?,?,?,?,?,?)");
  insertRv.run("rv1", "eo1", "w1", "text", "chunk", "GLP-1 receptor agonists demonstrate significant reduction in HbA1c levels compared to placebo");
  insertRv.run("rv2", "eo2", "w1", "text", "chunk", "Semaglutide showed cardiovascular benefits in the SUSTAIN-6 trial");
  insertRv.run("rv3", "eo3", "w2", "text", "chunk", "Metformin combined with SGLT2 inhibitors improved glycemic control");
  insertRv.run("rv4", "eo4", "w3", "text", "chunk", "GLP-1受体激动剂在2型糖尿病患者中显著降低糖化血红蛋白水平");

  const ftsCount = raw.query("SELECT COUNT(*) as cnt FROM retrieval_views_fts").get() as any;
  return `4 chunks inserted, FTS synced: ${ftsCount.cnt} rows`;
});

// 1e. FTS5 MATCH queries (exact CiteMine pattern: AND/OR, rank)
await runTest("FTS5 MATCH + AND/OR + rank + JOIN", async () => {
  // AND query (CiteMine entity-aware pattern)
  const andResults = raw
    .prepare(
      `SELECT rv.id, rv.content, w.title
     FROM retrieval_views_fts fts
     JOIN retrieval_views rv ON rv.rowid = fts.rowid
     JOIN works w ON w.id = rv.work_id
     WHERE retrieval_views_fts MATCH ?
       AND w.library_id IN ('lib1')
     ORDER BY rank
     LIMIT 10`
    )
    .all('"GLP" AND "receptor"') as any[];

  // OR query
  const orResults = raw
    .prepare(
      `SELECT rv.id, rv.content
     FROM retrieval_views_fts fts
     JOIN retrieval_views rv ON rv.rowid = fts.rowid
     WHERE retrieval_views_fts MATCH ?
     ORDER BY rank LIMIT 10`
    )
    .all('"semaglutide" OR "metformin"') as any[];

  // Chinese query
  const zhResults = raw
    .prepare(
      `SELECT rv.id, rv.content
     FROM retrieval_views_fts fts
     JOIN retrieval_views rv ON rv.rowid = fts.rowid
     WHERE retrieval_views_fts MATCH ?
     ORDER BY rank LIMIT 10`
    )
    .all("受体激动剂") as any[];

  return `AND=${andResults.length} hits, OR=${orResults.length} hits, ZH=${zhResults.length} hits`;
});

// 1f. Drizzle ORM integration
await runTest("Drizzle ORM + bun:sqlite adapter", async () => {
  const { drizzle } = await import("drizzle-orm/bun-sqlite");
  const { sql } = await import("drizzle-orm");
  const db = drizzle(raw);

  // Basic query
  const rows = db.all(sql`SELECT id, title, year FROM works ORDER BY year DESC`);

  // Aggregation (CiteMine uses SQL COUNT/GROUP BY)
  const agg = db.all(sql`SELECT library_id, COUNT(*) as cnt FROM works GROUP BY library_id`);

  return `Drizzle query: ${rows.length} works, aggregation: ${JSON.stringify(agg)}`;
});

// 1g. Transactions (CiteMine: batch writes in single transaction)
await runTest("Drizzle transaction + batch INSERT", async () => {
  const { drizzle } = await import("drizzle-orm/bun-sqlite");
  const { sql } = await import("drizzle-orm");
  const db = drizzle(raw);

  // Simulate CiteMine's batch write pattern: collect results, then single transaction
  const batchData = Array.from({ length: 100 }, (_, i) => ({
    id: `batch-${i}`,
    objectId: `eo-batch-${i}`,
    workId: "w1",
    content: `Batch evidence chunk ${i} about pharmacokinetics of semaglutide`,
  }));

  db.run(sql`BEGIN`);
  try {
    const stmt = raw.prepare(
      "INSERT INTO retrieval_views (id, object_id, work_id, object_type, view_type, content) VALUES (?,?,?,?,?,?)"
    );
    for (const d of batchData) {
      stmt.run(d.id, d.objectId, d.workId, "text", "chunk", d.content);
    }
    db.run(sql`COMMIT`);
  } catch (e) {
    db.run(sql`ROLLBACK`);
    throw e;
  }

  const total = raw.query("SELECT COUNT(*) as cnt FROM retrieval_views").get() as any;
  const ftsTotal = raw.query("SELECT COUNT(*) as cnt FROM retrieval_views_fts").get() as any;
  return `batch inserted 100 rows in transaction, total=${total.cnt}, FTS synced=${ftsTotal.cnt}`;
});

// 1h. FK CASCADE delete (CiteMine relies on this)
await runTest("FK CASCADE delete", async () => {
  const before = raw.query("SELECT COUNT(*) as cnt FROM works").get() as any;
  const rvBefore = raw.query("SELECT COUNT(*) as cnt FROM retrieval_views").get() as any;

  raw.exec("DELETE FROM libraries WHERE id = 'lib1'");

  const after = raw.query("SELECT COUNT(*) as cnt FROM works").get() as any;
  const rvAfter = raw.query("SELECT COUNT(*) as cnt FROM retrieval_views").get() as any;
  const ftsAfter = raw.query("SELECT COUNT(*) as cnt FROM retrieval_views_fts").get() as any;

  return `CASCADE: works ${before.cnt}→${after.cnt}, rv ${rvBefore.cnt}→${rvAfter.cnt}, fts=${ftsAfter.cnt}`;
});

// 1i. raw sqlite.prepare() with parameter binding (CiteMine uses this for FTS)
await runTest("raw prepare + named/positional params", async () => {
  raw.exec("INSERT INTO libraries VALUES ('lib2', 'Params Test', 1, datetime('now'))");
  raw.exec("INSERT INTO works VALUES ('w-param', 'lib2', 'Test Paper', 'Author A', 2025, '10.9999/x', 'local', 'en', datetime('now'))");

  // Positional (CiteMine pattern)
  const r1 = raw.prepare("SELECT * FROM works WHERE library_id = ? AND year > ?").all("lib2", 2020) as any[];

  // $named (some Drizzle internals use this)
  const r2 = raw.prepare("SELECT * FROM works WHERE id = $id").all({ $id: "w-param" }) as any[];

  return `positional=${r1.length} rows, named=${r2.length} rows`;
});

raw.close();

// ═══════════════════════════════════════════════════════════════════
//  BLOCKER 2: Bun.WebView (replacing Patchright)
//  CiteMine uses Patchright for: S2 search, anti-bot PDF download,
//  publisher scraping (Wiley/Frontiers/IEEE selectors)
// ═══════════════════════════════════════════════════════════════════

console.log("\n── Blocker 2: Bun.WebView ──────────────────────────────────");

// @ts-ignore
const WebView = Bun?.WebView;
if (!WebView) {
  results.push({ name: "Bun.WebView availability", status: "FAIL", timeMs: 0, detail: "Bun.WebView not found" });
} else {
  // 2a. Basic page load + evaluate
  await runTest("WebView: page load + evaluate", async () => {
    // @ts-ignore
    const view = new WebView({
      url: "data:text/html,<html><head><title>Test</title></head><body><h1 id='t'>Hello</h1><p id='p'>World</p></body></html>",
      headless: true,
    });
    await new Promise((r) => setTimeout(r, 2000));
    // @ts-ignore
    const title = await view.evaluate("document.title");
    // @ts-ignore
    const h1 = await view.evaluate("document.getElementById('t')?.textContent");
    // @ts-ignore
    const p = await view.evaluate("document.getElementById('p')?.textContent");
    // @ts-ignore
    await view.close();
    return `title="${title}", h1="${h1}", p="${p}"`;
  });

  // 2b. Navigate to real URL + extract text (simulates S2/publisher scraping)
  await runTest("WebView: navigate + real page scraping", async () => {
    // @ts-ignore
    const view = new WebView({
      url: "https://httpbin.org/html",
      headless: true,
    });
    await new Promise((r) => setTimeout(r, 5000));
    // @ts-ignore
    const text = await view.evaluate("document.querySelector('h1')?.textContent || document.body?.textContent?.slice(0, 100)");
    // @ts-ignore
    await view.close();
    return `extracted: "${String(text).slice(0, 80)}"`;
  });

  // 2c. JavaScript execution (CiteMine runs JS to extract structured data)
  await runTest("WebView: complex JS evaluation", async () => {
    const html = `data:text/html,<html><body>
      <div class="result" data-id="p1"><span class="title">Paper One</span><span class="year">2024</span></div>
      <div class="result" data-id="p2"><span class="title">Paper Two</span><span class="year">2023</span></div>
      <div class="result" data-id="p3"><span class="title">Paper Three</span><span class="year">2025</span></div>
    </body></html>`;
    // @ts-ignore
    const view = new WebView({ url: html, headless: true });
    await new Promise((r) => setTimeout(r, 2000));
    // @ts-ignore
    const data = await view.evaluate(`
      JSON.stringify(
        Array.from(document.querySelectorAll('.result')).map(el => ({
          id: el.dataset.id,
          title: el.querySelector('.title')?.textContent,
          year: parseInt(el.querySelector('.year')?.textContent || '0')
        }))
      )
    `);
    // @ts-ignore
    await view.close();
    const parsed = JSON.parse(data as string);
    return `extracted ${parsed.length} results: ${parsed.map((r: any) => r.title).join(", ")}`;
  });

  // 2d. Cookie persistence (CiteMine uses persistent context for CF cookies)
  await runTest("WebView: cookie read", async () => {
    // @ts-ignore
    const view = new WebView({
      url: "data:text/html,<html><body><script>document.cookie='test_ck=bun123;path=/';</script><p id='c'></p></body></html>",
      headless: true,
    });
    await new Promise((r) => setTimeout(r, 2000));
    // @ts-ignore
    const cookies = await view.evaluate("document.cookie");
    // @ts-ignore
    await view.close();
    return `cookies: "${cookies}"`;
  });

  // 2e. User-Agent / navigator.webdriver detection (anti-bot key signal)
  await runTest("WebView: anti-bot signals check", async () => {
    // @ts-ignore
    const view = new WebView({
      url: "data:text/html,<html><body>check</body></html>",
      headless: true,
    });
    await new Promise((r) => setTimeout(r, 2000));
    // @ts-ignore
    const webdriver = await view.evaluate("navigator.webdriver");
    // @ts-ignore
    const ua = await view.evaluate("navigator.userAgent");
    // @ts-ignore
    const plugins = await view.evaluate("navigator.plugins.length");
    // @ts-ignore
    const langs = await view.evaluate("JSON.stringify(navigator.languages)");
    // @ts-ignore
    await view.close();
    return `webdriver=${webdriver}, plugins=${plugins}, langs=${langs}, UA=${String(ua).slice(0, 60)}...`;
  });
}

// ═══════════════════════════════════════════════════════════════════
//  Report
// ═══════════════════════════════════════════════════════════════════

console.log("\n" + "═".repeat(70));
console.log("  Bun 1.3.12 Blocker Test Results");
// @ts-ignore
console.log("  Runtime: Bun " + (typeof Bun !== "undefined" ? Bun.version : "N/A"));
console.log("═".repeat(70) + "\n");

const maxName = Math.max(...results.map((r) => r.name.length));
for (const r of results) {
  const icon = r.status === "PASS" ? "[OK]" : "[XX]";
  const ms = r.timeMs.toFixed(0).padStart(6) + "ms";
  console.log(`  ${icon} ${r.name.padEnd(maxName + 2)} ${ms}  ${r.detail}`);
}

const passed = results.filter((r) => r.status === "PASS").length;
const failed = results.filter((r) => r.status === "FAIL").length;
console.log("\n" + "─".repeat(70));
console.log(`  Total: ${results.length}  Passed: ${passed}  Failed: ${failed}`);
console.log("─".repeat(70));

// Cleanup
try {
  rmSync(TMP, { recursive: true });
} catch {}

process.exit(failed > 0 ? 1 : 0);
