import "dotenv/config";

const KEY = process.env["S2_API_KEY"];
const PASS = "✅";
const FAIL = "❌";

// --- Bulk Search ---
console.log("═══ Bulk Search ═══");
const { searchS2Bulk } = await import("@/Providers/Search/SemanticScholar");
const bulk = await searchS2Bulk("quantum error correction surface codes", 10, KEY);
console.log(`  Results: ${bulk.length} ${bulk.length > 0 ? PASS : FAIL}`);
console.log(`  Sorted by citations: ${bulk[0]?.citationCount ?? 0} >= ${bulk[1]?.citationCount ?? 0} ${(bulk[0]?.citationCount ?? 0) >= (bulk[1]?.citationCount ?? 0) ? PASS : FAIL}`);
for (const p of bulk.slice(0, 3)) {
  console.log(`  [${p.citationCount}] ${p.title.slice(0, 70)}`);
}

// --- Batch Lookup ---
console.log("\n═══ Batch Lookup ═══");
const { batchLookupS2 } = await import("@/Providers/Search/SemanticScholar");
const batch = await batchLookupS2(
  ["DOI:10.1038/s41586-023-06096-3", "DOI:10.1126/science.abi8378"],
  undefined,
  KEY,
);
console.log(`  Results: ${batch.length}/2 ${batch.length === 2 ? PASS : FAIL}`);
for (const p of batch) {
  console.log(`  "${p.title.slice(0, 60)}" abstract=${p.abstract != null ? p.abstract.length + "ch" : "null"}`);
}

// --- Recommendations ---
console.log("\n═══ Recommendations ═══");
const { getS2Recommendations } = await import("@/Providers/Search/SemanticScholar");
const seedIds = bulk.slice(0, 3).map((p) => p.paperId);
console.log(`  Seeds: ${seedIds.length} papers`);
const recs = await getS2Recommendations(seedIds, [], 10, KEY);
console.log(`  Recommendations: ${recs.length} ${recs.length > 0 ? PASS : FAIL}`);
for (const p of recs.slice(0, 5)) {
  console.log(`  [${p.citationCount}] ${p.title.slice(0, 70)}`);
}

console.log("\nDone.");
