/**
 * End-to-end local retrieval test: planQuery → FTS+ANN → RRF → rerank
 * Usage: bun run scripts/test-local-retrieval.ts
 */
import { initializeDatabase } from "@/db/seed";
import { planQuery } from "@/services/query-planner";
import { localRetrieval } from "@/services/local-retrieval";
import { rerank } from "@/services/reranker";
import { fuseCandidates } from "@/services/candidate-fusion";

await initializeDatabase();

const question = "What methods are used for table extraction from PDFs?";
console.log(`\n[TEST] Question: "${question}"`);

// 1. Query planning
console.log("\n[TEST] Step 1: Query planning...");
const t0 = performance.now();
const plan = await planQuery(question);
const planMs = (performance.now() - t0).toFixed(0);
console.log(`[TEST] Plan generated in ${planMs}ms`);
console.log(`  rewrites: ${JSON.stringify(plan.rewrites)}`);
console.log(`  keyphrases: ${JSON.stringify(plan.keyphrases)}`);
console.log(`  keywords: ${JSON.stringify(plan.keywords)}`);

// 2. Local retrieval (FTS + ANN + RRF)
console.log("\n[TEST] Step 2: Local retrieval...");
const t1 = performance.now();
const candidates = await localRetrieval(plan);
const retrievalMs = (performance.now() - t1).toFixed(0);
console.log(`[TEST] Retrieved ${candidates.length} candidates in ${retrievalMs}ms`);

const ftsCount = candidates.filter((c) => c.strategy === "fts").length;
const annCount = candidates.filter((c) => c.strategy === "ann").length;
console.log(`  FTS-origin: ${ftsCount}, ANN-origin: ${annCount}`);

console.log("[TEST] Top 5 by RRF:");
for (const c of candidates.slice(0, 5)) {
  console.log(
    `  [${c.objectType}/${c.strategy}] rrf=${c.rrfScore.toFixed(4)} "${c.content.slice(0, 80)}"`,
  );
}

// 3. Rerank
console.log("\n[TEST] Step 3: Reranking...");
const t2 = performance.now();
const reranked = await rerank(plan.originalQuestion, candidates);
const rerankMs = (performance.now() - t2).toFixed(0);
console.log(`[TEST] Reranked → ${reranked.length} top candidates in ${rerankMs}ms`);

console.log("[TEST] Top 5 after rerank:");
for (const c of reranked.slice(0, 5)) {
  console.log(
    `  [${c.objectType}] rerank=${c.rerankScore?.toFixed(4)} "${c.content.slice(0, 80)}"`,
  );
}

// 4. Candidate fusion (trivial in Phase 3, but validate API)
const fused = fuseCandidates(reranked);
console.log(`\n[TEST] Fused: ${fused.length} candidates`);

const totalMs = (performance.now() - t0).toFixed(0);
console.log(`\n[TEST] Total pipeline: ${totalMs}ms`);
console.log("[TEST] Done.");
