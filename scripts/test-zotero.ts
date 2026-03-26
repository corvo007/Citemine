import "dotenv/config";
/**
 * Zotero Integration Test — structured assertions on all operations.
 *
 * Prerequisites:
 *   - Zotero 7 running with at least one collection containing PDFs
 *   - BBT plugin + debug-bridge extension for export test
 *
 * Usage:
 *   BBT_TOKEN=your-token npx tsx scripts/test-zotero.ts [collectionKey]
 */

import { initializeDatabase } from "@/DB/Seed";
import { getCurrentLibraryId } from "@/Services/Library";
import {
  getZoteroStatus,
  listZoteroCollections,
  importFromZotero,
  exportToZotero,
  syncFromZotero,
} from "@/Services/Zotero";
import {
  zoteroImportResultSchema,
  zoteroExportResultSchema,
  zoteroSyncResultSchema,
  zoteroCollectionInfoSchema,
} from "@/Types/Zotero";
import { z } from "zod";

const BBT_TOKEN = process.env["BBT_TOKEN"];
const COLLECTION_KEY = process.argv[2] ?? undefined;

// ── Test harness ──

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string): void {
  if (!condition) {
    failed++;
    console.log(`    ✗ ${msg}`);
    throw new Error(`Assertion failed: ${msg}`);
  }
  console.log(`    ✓ ${msg}`);
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  console.log(`\n── ${name} ──`);
  try {
    await fn();
    passed++;
    console.log(`  PASS`);
  } catch (err) {
    console.log(`  FAIL: ${(err as Error).message}`);
  }
}

// ── Main ──

async function main(): Promise<void> {
  await initializeDatabase();
  const libraryId = getCurrentLibraryId();

  console.log("╔══════════════════════════════════════════════════════════════╗");
  console.log("║  Zotero Integration Test                                    ║");
  console.log("╚══════════════════════════════════════════════════════════════╝");
  console.log(`  Library: ${libraryId}`);
  if (COLLECTION_KEY != null) console.log(`  Collection: ${COLLECTION_KEY}`);
  if (BBT_TOKEN != null) console.log(`  BBT token: present`);

  // 1. Status
  await test("1. Status", async () => {
    const status = await getZoteroStatus();
    assert(status.available === true, "Zotero is available");
  });

  // 2. Collections
  await test("2. Collections", async () => {
    const collections = await listZoteroCollections();
    assert(collections.length > 0, `Found ${collections.length} collections`);

    const parsed = z.array(zoteroCollectionInfoSchema).safeParse(collections);
    assert(parsed.success, "All collections match ZoteroCollectionInfo schema");

    for (const c of collections.slice(0, 5)) {
      assert(typeof c.key === "string" && c.key.length > 0, `"${c.name}" has valid key`);
      assert(c.itemCount >= 0, `"${c.name}" itemCount >= 0 (${c.itemCount})`);
    }
  });

  // 3. Import
  await test("3. Import", async () => {
    const result = await importFromZotero(COLLECTION_KEY, libraryId);

    const parsed = zoteroImportResultSchema.safeParse(result);
    assert(parsed.success, "Result matches ZoteroImportResult schema");
    assert(result.total > 0, `total > 0 (${result.total})`);
    assert(
      result.imported + result.skipped + result.failed === result.total,
      `imported(${result.imported}) + skipped(${result.skipped}) + failed(${result.failed}) = total(${result.total})`,
    );
    assert(result.failed === 0, `failed === 0 (${result.failed})`);
  });

  // 4. Re-import (dedup)
  await test("4. Re-import (dedup)", async () => {
    const result = await importFromZotero(COLLECTION_KEY, libraryId);

    assert(result.imported === 0, `dedup: imported === 0 (got ${result.imported})`);
    assert(result.skipped === result.total, `all skipped: ${result.skipped} === ${result.total}`);
  });

  // 5. Export (conditional on BBT_TOKEN)
  if (BBT_TOKEN != null) {
    await test("5. Export", async () => {
      const result = await exportToZotero(BBT_TOKEN, undefined, COLLECTION_KEY, libraryId);

      const parsed = zoteroExportResultSchema.safeParse(result);
      assert(parsed.success, "Result matches ZoteroExportResult schema");
      assert(
        result.exported + result.skipped + result.failed === result.total,
        `exported(${result.exported}) + skipped(${result.skipped}) + failed(${result.failed}) = total(${result.total})`,
      );
    });
  } else {
    console.log("\n── 5. Export (SKIPPED — no BBT_TOKEN) ──");
  }

  // 6. Sync
  await test("6. Sync", async () => {
    const result = await syncFromZotero(COLLECTION_KEY, libraryId);

    const parsed = zoteroSyncResultSchema.safeParse(result);
    assert(parsed.success, "Result matches ZoteroSyncResult schema");
    assert(result.failed === 0, `failed === 0 (${result.failed})`);
    assert(
      result.imported + result.updated + result.skipped + result.failed === result.total,
      `imported(${result.imported}) + updated(${result.updated}) + skipped(${result.skipped}) + failed(${result.failed}) = total(${result.total})`,
    );
  });

  // ── Summary ──
  const total = passed + failed;
  console.log("\n══════════════════════════════════════════════════════════════");
  console.log(`  ${passed}/${total} tests passed${failed > 0 ? ` (${failed} FAILED)` : ""}`);
  console.log("══════════════════════════════════════════════════════════════");
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
