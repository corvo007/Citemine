/**
 * Comprehensive retrieval quality & error handling test.
 * Tests: relevant queries, irrelevant queries, edge cases, error scenarios.
 * Usage: bun run scripts/test-retrieval-quality.ts
 */
import { initializeDatabase } from "@/db/seed";
import { planQuery } from "@/services/query-planner";
import { localRetrieval } from "@/services/local-retrieval";
import { rerank } from "@/services/reranker";

await initializeDatabase();

// --- Test 1: Query matching Self-Memory RAG paper ---
await testQuery(
  "How does self-memory improve retrieval-augmented generation?",
  "Should match Self-Memory RAG paper",
);

// --- Test 2: Query matching YOLOv10 paper ---
await testQuery(
  "What is the architecture of YOLOv10 for real-time object detection?",
  "Should match YOLOv10 paper",
);

// --- Test 3: Irrelevant query (no paper matches well) ---
await testQuery(
  "How to cook spaghetti carbonara at home?",
  "Should return low-confidence or few results",
);

// --- Test 4: Very short query ---
await testQuery("YOLO", "Single keyword — should still return results");

// --- Test 5: FTS-friendly exact phrase ---
await testQuery(
  "NMS-free training strategy",
  "Exact phrase from YOLOv10 — should hit FTS",
);

// --- Test 6: Empty/whitespace keyphrases (edge case for FTS) ---
console.log("\n=== Test 6: Direct FTS edge case ===");
try {
  const plan = { originalQuestion: "test", rewrites: [], keyphrases: [""], keywords: [] };
  const results = await localRetrieval(plan);
  console.log(`Empty keyphrase: ${results.length} results (should be 0 or error-free)`);
} catch (e) {
  console.log(`Empty keyphrase error: ${(e as Error).message}`);
}

console.log("\n=== All tests complete ===");

// --- Helper ---
async function testQuery(question: string, expectation: string): Promise<void> {
  console.log(`\n=== "${question}" ===`);
  console.log(`Expectation: ${expectation}`);

  const t0 = performance.now();
  const plan = await planQuery(question);
  const planMs = (performance.now() - t0).toFixed(0);

  const t1 = performance.now();
  const candidates = await localRetrieval(plan);
  const retrievalMs = (performance.now() - t1).toFixed(0);

  const ftsCount = candidates.filter((c) => c.strategy === "fts").length;
  const annCount = candidates.filter((c) => c.strategy === "ann").length;

  const t2 = performance.now();
  const reranked = await rerank(plan.originalQuestion, candidates);
  const rerankMs = (performance.now() - t2).toFixed(0);

  console.log(`Plan: ${planMs}ms | Retrieval: ${retrievalMs}ms (FTS:${ftsCount} ANN:${annCount}) | Rerank: ${rerankMs}ms`);
  console.log(`Candidates: ${candidates.length} → Reranked: ${reranked.length}`);

  if (reranked.length > 0) {
    console.log("Top 3 reranked:");
    for (const c of reranked.slice(0, 3)) {
      const contentPreview = c.content.slice(0, 100).replace(/\n/g, "\\n");
      console.log(
        `  [${c.objectType}] score=${c.rerankScore?.toFixed(4)} workId=${c.workId.slice(0, 15)}… "${contentPreview}"`,
      );
    }
  }

  // Check which works are represented in top results
  const topWorkIds = [...new Set(reranked.map((c) => c.workId))];
  console.log(`Works in top results: ${topWorkIds.length}`);
}
