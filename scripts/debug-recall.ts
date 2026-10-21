/**
 * Debug why irrelevant papers get recalled.
 * Traces a specific paper through every retrieval path to find which signal pulls it in.
 *
 * Usage: npx tsx scripts/debug-recall.ts "<query>" "<doi_or_title_substr>" [--library <id>]
 */
import { getSettings } from "@/Services/Settings";
import { getLanguageDistribution } from "@/Services/Library/PaperRepository";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { ftsSearch, ftsEntitySearch, annSearch, fillContent } from "@/Services/Query/LocalRetrieval";
import { filterShortChunks } from "@/Services/Query/EvidenceQuality";
import { rrfFuse } from "@/Lib/RRF";
import { rerank } from "@/Services/Query/Reranker";
import { fuseCandidates } from "@/Lib/CandidateFusion";
import { db } from "@/DB/Client";
import { sql } from "drizzle-orm";
import { localConceptGroups } from "@/Lib/LexicalConcepts";

const question = process.argv[2];
const targetPattern = process.argv[3]?.toLowerCase();
if (!question || !targetPattern) {
  console.error("Usage: npx tsx scripts/debug-recall.ts <query> <doi_or_title_substr> [--library <id>]");
  process.exit(1);
}

const libIdx = process.argv.indexOf("--library");
const libraryId = libIdx >= 0 ? process.argv[libIdx + 1]! : "test-final";

// Find target paper workIds
const targetWorks = (
  db.all(sql`SELECT w.id, w.title, w.doi FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ${libraryId}`) as {
    id: string;
    title: string | null;
    doi: string | null;
  }[]
).filter(
  (w) =>
    (w.doi && w.doi.toLowerCase().includes(targetPattern)) ||
    (w.title && w.title.toLowerCase().includes(targetPattern)),
);
const targetIds = new Set(targetWorks.map((w) => w.id));
console.log(`\nTarget papers matching "${targetPattern}": ${targetWorks.length}`);
for (const w of targetWorks) console.log(`  ${w.id} | ${w.doi} | ${w.title?.slice(0, 60)}`);
if (targetIds.size === 0) {
  console.error("No matching papers found.");
  process.exit(1);
}

function trace(label: string, candidates: { workId: string; rrfScore: number; rank: number }[]) {
  const hits = candidates.filter((c) => targetIds.has(c.workId));
  const total = candidates.length;
  if (hits.length === 0) {
    console.log(`  ${label}: 0 hits (${total} total)`);
  } else {
    console.log(`  ${label}: ${hits.length} hits (${total} total)`);
    for (const h of hits.slice(0, 5)) {
      const pos = candidates.indexOf(h);
      console.log(`    pos=${pos + 1} rank=${h.rank} rrf=${h.rrfScore.toFixed(4)}`);
    }
  }
}

async function main() {
  const settings = getSettings();
  const langDist = getLanguageDistribution(libraryId);
  const limit = settings.retrieval.maxCandidates;

  const plan = await planQuery(question, settings.llm.planner, undefined, langDist);
  console.log(`\ncoreEntities: ${JSON.stringify(plan.coreEntities)}`);

  console.log("\n=== Individual Retrieval Paths ===");

  const earlyFts = ftsSearch([question], limit, libraryId);
  trace("Early FTS (OR)", earlyFts);

  const earlyAnn = await annSearch([question], limit, libraryId);
  trace("Early ANN", earlyAnn);

  const expandedFts = ftsSearch(
    [...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])],
    limit,
    libraryId,
    localConceptGroups(plan),
  );
  trace("Expanded FTS (concepts AND, words OR)", expandedFts);

  const expandedAnn = await annSearch([...plan.rewrites, ...(plan.nativeRewrites ?? [])], limit, libraryId);
  trace("Expanded ANN", expandedAnn);

  const entityFts = ftsEntitySearch(localConceptGroups(plan), limit, libraryId);
  trace("Concept-only FTS", entityFts);

  console.log("\n=== RRF Fusion ===");
  const { ftsWeight, annWeight } = settings.retrieval;
  const lists = [earlyFts, earlyAnn, expandedFts, expandedAnn];
  const weights = [ftsWeight, annWeight, ftsWeight, annWeight];
  if (entityFts.length > 0) {
    lists.push(entityFts);
    weights.push(ftsWeight);
  }
  const fused = rrfFuse(lists, settings.retrieval.rrfK, weights);
  await fillContent(fused);
  const filtered = filterShortChunks(fused);
  trace("After RRF + filter", filtered);

  console.log("\n=== Dedup + Rerank ===");
  const diverse = fuseCandidates(filtered);
  trace("After dedup", diverse);

  let reranked;
  try {
    reranked = await rerank(question, diverse);
  } catch {
    console.log("  Reranker failed, using diverse as-is");
    reranked = diverse;
  }
  trace("After rerank", reranked);

  // Show where target papers rank in final list
  const targetInFinal = reranked
    .map((c, i) => ({ pos: i + 1, ...c, isTarget: targetIds.has(c.workId) }))
    .filter((c) => c.isTarget);

  if (targetInFinal.length > 0) {
    console.log("\n=== Target in final ranking ===");
    for (const c of targetInFinal) {
      console.log(
        `  #${c.pos}: rerank=${(c as any).rerankScore?.toFixed(3) ?? "null"} rrf=${c.rrfScore.toFixed(4)} content=${c.content.slice(0, 60)}`,
      );
    }
  } else {
    console.log("\n  Target NOT in final results");
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
