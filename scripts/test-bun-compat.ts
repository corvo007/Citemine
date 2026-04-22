/**
 * Bun 1.3.12 compatibility test for CiteMine's native addons + Bun.WebView.
 *
 * Run: bun scripts/test-bun-compat.ts
 *
 * Tests 6 native addons + bun:sqlite + Bun.WebView, reports pass/fail for each.
 */

import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from "fs";
import path from "path";

const TMP = path.join(process.env.TEMP ?? "/tmp", "bun-compat-test");
if (!existsSync(TMP)) mkdirSync(TMP, { recursive: true });

interface TestResult {
  name: string;
  status: "PASS" | "FAIL" | "SKIP";
  timeMs: number;
  detail: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<string>): Promise<void> {
  const t0 = performance.now();
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", timeMs: performance.now() - t0, detail });
  } catch (err: any) {
    results.push({
      name,
      status: "FAIL",
      timeMs: performance.now() - t0,
      detail: err?.message?.slice(0, 300) ?? String(err),
    });
  }
}

// ─── 1. better-sqlite3 (Node NAPI) ─────────────────────────────────────────

await runTest("better-sqlite3", async () => {
  const Database = (await import("better-sqlite3")).default;
  const dbPath = path.join(TMP, "test-bs3.db");
  const db = new Database(dbPath);
  db.exec("CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, val TEXT)");
  db.prepare("INSERT INTO t (val) VALUES (?)").run("hello-from-bun");
  const row = db.prepare("SELECT val FROM t WHERE id = 1").get() as any;
  db.close();
  unlinkSync(dbPath);
  return `read back: "${row.val}"`;
});

// ─── 2. bun:sqlite (built-in, as potential replacement) ────────────────────

await runTest("bun:sqlite", async () => {
  // @ts-ignore — bun:sqlite only exists in Bun runtime
  const { Database } = await import("bun:sqlite");
  const dbPath = path.join(TMP, "test-bunsql.db");
  const db = new Database(dbPath);
  db.exec("CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, val TEXT)");
  db.run("INSERT INTO t (val) VALUES (?)", "hello-bun-sqlite");
  const row = db.query("SELECT val FROM t WHERE id = 1").get() as any;
  db.close();
  unlinkSync(dbPath);
  return `read back: "${row.val}", FTS5 support: ${checkFts5(Database)}`;
});

function checkFts5(Database: any): string {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE VIRTUAL TABLE fts_test USING fts5(content)");
    db.exec("INSERT INTO fts_test VALUES ('test phrase')");
    const r = db.query("SELECT * FROM fts_test WHERE fts_test MATCH 'test'").get();
    db.close();
    return r ? "YES" : "NO";
  } catch {
    db.close();
    return "NO";
  }
}

// ─── 3. @lancedb/lancedb (Rust NAPI) ──────────────────────────────────────

await runTest("@lancedb/lancedb", async () => {
  const lancedb = await import("@lancedb/lancedb");
  const dbDir = path.join(TMP, "lance-test");
  const db = await lancedb.connect(dbDir);
  const data = [
    { id: 1, text: "hello", vector: Array.from({ length: 8 }, () => Math.random()) },
    { id: 2, text: "world", vector: Array.from({ length: 8 }, () => Math.random()) },
  ];
  const table = await db.createTable("test_vectors", data, { mode: "overwrite" });
  const count = await table.countRows();
  return `created table with ${count} rows, vector dim=8`;
});

// ─── 4. impit (Rust NAPI — TLS fingerprint HTTP client) ───────────────────

await runTest("impit", async () => {
  const { Impit } = await import("impit");
  const client = new Impit({ timeout: 10_000 });
  const res = await client.fetch("https://httpbin.org/get", {
    headers: { "User-Agent": "bun-compat-test/1.0" },
  });
  const body = await res.text();
  const parsed = JSON.parse(body);
  return `status=${res.status}, origin=${parsed.origin}`;
});

// ─── 5. mupdf (C NAPI — PDF parsing) ──────────────────────────────────────

await runTest("mupdf", async () => {
  const mupdf = await import("mupdf");
  // Create a minimal PDF in memory to test parsing
  const pdfPath = path.join(TMP, "test.pdf");
  // Use mupdf to create a doc if possible, otherwise test with a dummy
  const doc = new mupdf.PDFDocument();
  const page = doc.addPage([0, 0, 612, 792], 0, null, "");
  doc.insertPage(-1, page);
  const buf = doc.saveToBuffer("linearize");
  const bytes = buf.asUint8Array();
  writeFileSync(pdfPath, bytes);

  // Re-open and read
  const readBuf = readFileSync(pdfPath);
  const doc2 = mupdf.Document.openDocument(readBuf, "application/pdf");
  const pageCount = doc2.countPages();
  unlinkSync(pdfPath);
  return `created + parsed PDF: ${pageCount} page(s), mupdf loaded OK`;
});

// ─── 6. sharp (C NAPI — image processing) ─────────────────────────────────

await runTest("sharp", async () => {
  const sharp = (await import("sharp")).default;
  // Create a 100x100 red PNG
  const buf = await sharp({
    create: { width: 100, height: 100, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .png()
    .toBuffer();
  const meta = await sharp(buf).metadata();
  return `generated ${meta.width}x${meta.height} ${meta.format}, ${buf.length} bytes`;
});

// ─── 7. patchright (Chromium IPC — the original blocker) ──────────────────

await runTest("patchright", async () => {
  const { chromium } = await import("patchright");
  const browser = await chromium.launch({ headless: true, timeout: 15_000 });
  const page = await browser.newPage();
  await page.goto("data:text/html,<h1>Bun+Patchright</h1>", { timeout: 10_000 });
  const title = await page.locator("h1").textContent();
  await browser.close();
  return `page loaded, h1="${title}"`;
});

// ─── 8. Bun.WebView (built-in headless browser) ──────────────────────────

await runTest("Bun.WebView", async () => {
  // @ts-ignore — Bun.WebView only exists in Bun runtime
  if (typeof Bun === "undefined" || !Bun.WebView) {
    throw new Error("Bun.WebView not available in this runtime");
  }
  // @ts-ignore
  const view = new Bun.WebView({
    url: "data:text/html,<h1 id='t'>Hello from WebView</h1>",
    headless: true,
  });
  // Wait for page load
  await new Promise((r) => setTimeout(r, 2000));
  // @ts-ignore
  const text = await view.evaluate("document.getElementById('t')?.textContent");
  // @ts-ignore
  await view.close();
  return `page loaded, h1="${text}"`;
});

// ─── 9. Drizzle + better-sqlite3 integration ─────────────────────────────

await runTest("drizzle + better-sqlite3", async () => {
  const Database = (await import("better-sqlite3")).default;
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const { sql } = await import("drizzle-orm");
  const dbPath = path.join(TMP, "test-drizzle.db");
  const sqlite = new Database(dbPath);
  const db = drizzle(sqlite);
  db.run(sql`CREATE TABLE IF NOT EXISTS drizzle_test (id INTEGER PRIMARY KEY, name TEXT)`);
  db.run(sql`INSERT INTO drizzle_test (name) VALUES ('bun-drizzle')`);
  const rows = db.all(sql`SELECT name FROM drizzle_test`);
  sqlite.close();
  unlinkSync(dbPath);
  return `Drizzle ORM works, got ${rows.length} row(s)`;
});

// ─── Report ───────────────────────────────────────────────────────────────

console.log("\n" + "═".repeat(70));
console.log("  Bun Compatibility Test Results");
console.log("  Runtime: Bun " + (typeof Bun !== "undefined" ? Bun.version : "N/A"));
console.log("  Platform: " + process.platform + " " + process.arch);
console.log("═".repeat(70) + "\n");

const maxName = Math.max(...results.map((r) => r.name.length));
for (const r of results) {
  const icon = r.status === "PASS" ? "[OK]" : r.status === "SKIP" ? "[--]" : "[XX]";
  const ms = r.timeMs.toFixed(0).padStart(6) + "ms";
  console.log(`  ${icon} ${r.name.padEnd(maxName + 2)} ${ms}  ${r.detail}`);
}

const passed = results.filter((r) => r.status === "PASS").length;
const failed = results.filter((r) => r.status === "FAIL").length;
console.log("\n" + "─".repeat(70));
console.log(`  Total: ${results.length}  Passed: ${passed}  Failed: ${failed}`);
console.log("─".repeat(70) + "\n");

// Save full results to JSON for later reference
const reportPath = path.join(TMP, "bun-compat-results.json");
writeFileSync(reportPath, JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2));
console.log(`  Full report saved to: ${reportPath}\n`);

process.exit(failed > 0 ? 1 : 0);
