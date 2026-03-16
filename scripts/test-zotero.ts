import "dotenv/config";
/**
 * Zotero Integration E2E Test — status, collections, import, export, sync.
 *
 * Prerequisites:
 *   - Zotero 7 running with at least one collection containing PDFs
 *   - BBT plugin installed + debug-bridge extension enabled
 *   - Token set in Zotero Config Editor: extensions.zotero.debug-bridge.token
 *
 * Usage:
 *   BBT_TOKEN=your-token npx tsx scripts/test-zotero.ts [collectionKey]
 */

import { initializeDatabase } from "@/DB/Seed";
import {
  getZoteroStatus,
  listZoteroCollections,
  importFromZotero,
  exportToZotero,
  syncFromZotero,
} from "@/Services/Zotero";

const BBT_TOKEN = process.env["BBT_TOKEN"];
const COLLECTION_KEY = process.argv[2] ?? undefined;

async function main(): Promise<void> {
  await initializeDatabase();
  console.log("=== Zotero E2E Test ===\n");

  // 1. Status
  console.log("── Step 1: Status ──");
  const status = await getZoteroStatus();
  console.log("Status:", status);
  if (!status.available) {
    console.error("Zotero is not running. Aborting.");
    process.exit(1);
  }

  // 2. Collections
  console.log("\n── Step 2: Collections ──");
  const collections = await listZoteroCollections();
  console.log(`Found ${collections.length} collections:`);
  for (const c of collections.slice(0, 10)) {
    console.log(`  [${c.key}] ${c.name} (${c.itemCount} items)`);
  }

  // 3. Import
  console.log("\n── Step 3: Import ──");
  const importResult = await importFromZotero(COLLECTION_KEY);
  console.log("Import result:", importResult);

  // 4. Export (requires BBT token)
  if (BBT_TOKEN != null) {
    console.log("\n── Step 4: Export ──");
    const exportResult = await exportToZotero(BBT_TOKEN, undefined, COLLECTION_KEY);
    console.log("Export result:", exportResult);
  } else {
    console.log("\n── Step 4: Export (SKIPPED — no BBT_TOKEN) ──");
  }

  // 5. Sync
  console.log("\n── Step 5: Sync ──");
  const syncResult = await syncFromZotero(COLLECTION_KEY);
  console.log("Sync result:", syncResult);

  console.log("\n=== Done ===");
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
