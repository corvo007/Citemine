/**
 * Full pipeline trace: shows what happens at each stage for apoferritin chunks.
 * Traces: FTS entity → RRF → rerank → blend → final
 */
import { getSettings } from "@/Services/Settings";
import { getLanguageDistribution } from "@/Services/Library/PaperRepository";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { ftsSearch, ftsEntitySearch, annSearch, fillContent, filterShortChunks } from "@/Services/Query/LocalRetrieval";
import { rrfFuse } from "@/Lib/RRF";
import { rerank } from "@/Services/Query/Reranker";
import { fuseCandidates } from "@/Lib/CandidateFusion";
import { db } from "@/DB/Client";
import { sql } from "drizzle-orm";

const question = process.argv[2] ?? "apoferritin drug delivery mechanisms in cancer therapy";
const libraryId = "test-final";

// Find apoferritin paper workIds for tracking
const apoWorkIds = new Set(
  (db.all(sql`SELECT w.id FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ${libraryId} AND lower(w.title) LIKE '%apoferritin%'`) as { id: string }[])
    .map((r) => r.id)
);
console.log(`\nApoferritin papers: ${apoWorkIds.size} workIds`);

function countApo(candidates: { workId: string }[], label: string): void {
  const apo = candidates.filter((c) => apoWorkIds.has(c.workId));
  const uniqueWorks = new Set(apo.map((c) => c.workId));
  console.log(`  ${label}: ${apo.length} chunks from ${uniqueWorks.size} papers (of ${candidates.length} total)`);
}

async function main() {
  const settings = getSettings();
  const langDist = getLanguageDistribution(libraryId);
  const limit = settings.retrieval.maxCandidates;

  // Plan
  const plan = await planQuery(question, settings.llm.planner, undefined, langDist);
  console.log(`coreEntities: ${JSON.stringify(plan.coreEntities)}`);
  console.log(`nativeRewrites: ${JSON.stringify(plan.nativeRewrites)}`);

  // Stage 1: Individual retrieval paths
  console.log("\n=== Stage 1: Individual Retrieval ===");

  const earlyFts = ftsSearch([question], limit, libraryId);
  countApo(earlyFts, "Early FTS (OR, no entities)");

  const earlyAnn = await annSearch([question], limit, libraryId);
  countApo(earlyAnn, "Early ANN (original question)");

  const expandedFts = ftsSearch([...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])], limit, libraryId, plan.coreEntities);
  countApo(expandedFts, "Expanded FTS (with entities)");

  const expandedAnn = await annSearch([...plan.rewrites, ...(plan.nativeRewrites ?? [])], limit, libraryId);
  countApo(expandedAnn, "Expanded ANN (en+zh rewrites)");

  const entityFts = plan.coreEntities ? ftsEntitySearch(plan.coreEntities, limit, libraryId) : [];
  countApo(entityFts, "Entity-only FTS");

  // Show entity FTS top ranks
  if (entityFts.length > 0) {
    console.log(`  Entity FTS top-3:`);
    for (const c of entityFts.slice(0, 3)) {
      console.log(`    rank=${c.rank} workId=${c.workId.slice(0, 8)} apo=${apoWorkIds.has(c.workId)}`);
    }
  }

  // Stage 2: RRF Fusion
  console.log("\n=== Stage 2: RRF Fusion ===");
  const { ftsWeight, annWeight } = settings.retrieval;
  const lists = [earlyFts, earlyAnn, expandedFts, expandedAnn, entityFts];
  const weights = [ftsWeight, annWeight, ftsWeight, annWeight, ftsWeight];
  const fused = rrfFuse(lists, settings.retrieval.rrfK, weights);
  await fillContent(fused);
  const withContent = filterShortChunks(fused);
  countApo(withContent, "After RRF + fill + filter");

  // Show where apoferritin chunks rank in RRF
  const apoInRrf = withContent
    .map((c, i) => ({ idx: i, workId: c.workId, rrfScore: c.rrfScore, apo: apoWorkIds.has(c.workId) }))
    .filter((c) => c.apo);
  if (apoInRrf.length > 0) {
    console.log(`  Apoferritin RRF positions: ${apoInRrf.map((a) => `#${a.idx + 1}(rrf=${a.rrfScore.toFixed(4)})`).join(", ")}`);
  }

  // Stage 3: Dedup + Rerank
  console.log("\n=== Stage 3: Reranking ===");
  const diverse = fuseCandidates(withContent);
  countApo(diverse, "After dedup/diversity");

  const reranked = await rerank(question, diverse);
  countApo(reranked, "After rerank");

  // Show reranker scores for apoferritin chunks
  const apoReranked = reranked.filter((c) => apoWorkIds.has(c.workId));
  for (const c of apoReranked.slice(0, 5)) {
    const pos = reranked.indexOf(c);
    console.log(`  #${pos + 1}: rerank=${c.rerankScore?.toFixed(3)} rrf=${c.rrfScore.toFixed(4)} content=${c.content.slice(0, 80)}`);
  }

  // Stage 4: Blending
  console.log("\n=== Stage 4: Final (top 10 by blended score) ===");
  const rrfRankMap = new Map<string, number>();
  for (const [i, c] of diverse.entries()) rrfRankMap.set(c.objectId, i + 1);

  const total = reranked.length;
  const blended = reranked.map((c) => {
    const rrfRank = rrfRankMap.get(c.objectId) ?? total;
    const normRrf = c.rrfScore / (1 + c.rrfScore);
    let rrfW: number;
    if (rrfRank <= 5) rrfW = 0.70;
    else if (rrfRank <= 15) rrfW = 0.50;
    else rrfW = 0.30;
    const score = c.rerankScore != null ? rrfW * normRrf + (1 - rrfW) * c.rerankScore : c.rrfScore;
    return { ...c, blendedScore: score, rrfRank };
  });
  blended.sort((a, b) => b.blendedScore - a.blendedScore);

  for (const c of blended.slice(0, 15)) {
    const apo = apoWorkIds.has(c.workId) ? " ★APO" : "";
    console.log(`  #${blended.indexOf(c) + 1}: blend=${c.blendedScore.toFixed(4)} rerank=${c.rerankScore?.toFixed(3)} rrf=${c.rrfScore.toFixed(4)} rrfRank=${c.rrfRank}${apo}`);
  }

  // Where are apoferritin chunks in the blended ranking?
  const apoBlended = blended.filter((c) => apoWorkIds.has(c.workId));
  if (apoBlended.length > 0) {
    console.log(`\n  Apoferritin in blended: positions ${apoBlended.map((c) => `#${blended.indexOf(c) + 1}`).join(", ")}`);
  } else {
    console.log(`\n  Apoferritin: NOT IN blended results at all`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
