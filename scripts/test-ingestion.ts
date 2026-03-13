/**
 * End-to-end ingestion test: OCR → projection → SQLite → embedding → LanceDB
 * Usage: bun run scripts/test-ingestion.ts
 */
import { initializeDatabase } from "@/db/seed";
import { ingestPaper } from "@/services/ingestion";
import { db, sqlite, getLanceDb } from "@/db/client";
import { works, evidenceObjects, retrievalViews } from "@/db/schema";
import { count } from "drizzle-orm";

const PDF_PATH = "OHR-Bench/pdfs/academic/2305.02437v3.pdf";

// 1. Initialize DB
await initializeDatabase();

// 2. Run ingestion
console.log(`\n[TEST] Ingesting ${PDF_PATH}...`);
const t0 = performance.now();

const workId = await ingestPaper({
  workId: `test-${Date.now()}`,
  pdfPath: PDF_PATH,
  sourceMode: "local",
  metadata: {
    title: "Test Paper 2305.02437v3",
  },
});

const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
console.log(`[TEST] Ingestion completed in ${elapsed}s, workId=${workId}`);

// 3. Verify SQLite data
const worksCount = db.select({ n: count() }).from(works).get();
const objectsCount = db.select({ n: count() }).from(evidenceObjects).get();
const viewsCount = db.select({ n: count() }).from(retrievalViews).get();

console.log(`\n[TEST] SQLite counts:`);
console.log(`  works: ${worksCount?.n}`);
console.log(`  evidence_objects: ${objectsCount?.n}`);
console.log(`  retrieval_views: ${viewsCount?.n}`);

// 4. Verify FTS5
const ftsResult = sqlite.query("SELECT count(*) as n FROM retrieval_views_fts").get() as { n: number };
console.log(`  retrieval_views_fts: ${ftsResult.n}`);

// 5. Verify LanceDB
const lanceDb = await getLanceDb();
const tableNames = await lanceDb.tableNames();
console.log(`\n[TEST] LanceDB tables: ${tableNames.join(", ")}`);

if (tableNames.includes("embeddings")) {
  const table = await lanceDb.openTable("embeddings");
  const rowCount = await table.countRows();
  console.log(`  embeddings rows: ${rowCount}`);
} else {
  console.log("  [WARN] No embeddings table found!");
}

// 6. Sample data
const sampleObjects = db.select().from(evidenceObjects).limit(5).all();
console.log(`\n[TEST] Sample evidence objects:`);
for (const obj of sampleObjects) {
  console.log(`  [${obj.objectType}] page=${obj.pageNum} caption="${(obj.caption ?? "").slice(0, 50)}"`);
}

console.log("\n[TEST] Done.");
