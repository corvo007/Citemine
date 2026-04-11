/**
 * Debug retrieval pipeline: shows planner output, FTS queries, language distribution.
 *
 * Usage: npx tsx scripts/debug-retrieval.ts "apoferritin drug delivery mechanisms in cancer therapy" [--library test-final]
 */
import { getSettings } from "@/Services/Settings";
import { getLanguageDistribution } from "@/Services/Library/PaperRepository";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { buildPlannerSystemPrompt } from "@/Services/Query/PlannerPrompt";
import { ftsSearch, annSearch } from "@/Services/Query/LocalRetrieval";

const question = process.argv[2];
if (!question) {
  console.error("Usage: npx tsx scripts/debug-retrieval.ts <question> [--library <id>]");
  process.exit(1);
}

const libIdx = process.argv.indexOf("--library");
const libraryId = libIdx >= 0 ? process.argv[libIdx + 1]! : "test-final";

async function main() {
  const settings = getSettings();

  // 1. Language distribution
  const langDist = getLanguageDistribution(libraryId);
  console.log("\n=== Language Distribution ===");
  console.log(JSON.stringify(langDist));

  // 2. Planner prompt (show the language section)
  const prompt = buildPlannerSystemPrompt(langDist);
  const langLine = prompt.split("\n").find((l) => l.includes("This library contains"));
  console.log("\n=== Planner Language Instruction ===");
  console.log(langLine ?? "(none)");

  // 3. Plan output
  console.log("\n=== Planning... ===");
  const plan = await planQuery(question, settings.llm.planner, undefined, langDist);
  console.log("cleanedQuestion:", plan.cleanedQuestion);
  console.log("coreEntities:", plan.coreEntities);
  console.log("rewrites:", plan.rewrites);
  console.log("keyphrases:", plan.keyphrases);
  console.log("keywords:", plan.keywords);
  console.log("queryIntent:", plan.queryIntent);
  console.log("sourceLanguage:", plan.sourceLanguage);
  console.log("nativeRewrites:", plan.nativeRewrites);
  console.log("nativeKeyphrases:", plan.nativeKeyphrases);

  // 4. FTS with and without coreEntities
  console.log("\n=== FTS (OR only, no coreEntities) ===");
  const ftsOr = ftsSearch([question], 20, libraryId);
  const orApo = ftsOr.filter((c) => c.title?.toLowerCase().includes("apoferritin"));
  console.log(`Total: ${ftsOr.length}, Apoferritin: ${orApo.length}`);
  for (const c of orApo.slice(0, 5)) {
    console.log(`  [${c.strategy}] rrf=${c.rrfScore.toFixed(4)} ${c.title?.slice(0, 80)}`);
  }

  console.log("\n=== FTS (with coreEntities) ===");
  const ftsCe = ftsSearch([question], 20, libraryId, plan.coreEntities);
  const ceApo = ftsCe.filter((c) => c.title?.toLowerCase().includes("apoferritin"));
  console.log(`Total: ${ftsCe.length}, Apoferritin: ${ceApo.length}`);
  for (const c of ceApo.slice(0, 5)) {
    console.log(`  [${c.strategy}] rrf=${c.rrfScore.toFixed(4)} ${c.title?.slice(0, 80)}`);
  }

  // 5. FTS with nativeKeyphrases (if any)
  if (plan.nativeKeyphrases && plan.nativeKeyphrases.length > 0) {
    console.log("\n=== FTS (nativeKeyphrases) ===");
    const ftsNative = ftsSearch(plan.nativeKeyphrases, 20, libraryId, plan.coreEntities);
    const natApo = ftsNative.filter((c) => c.title?.toLowerCase().includes("apoferritin"));
    console.log(`Total: ${ftsNative.length}, Apoferritin: ${natApo.length}`);
    for (const c of natApo.slice(0, 5)) {
      console.log(`  [${c.strategy}] rrf=${c.rrfScore.toFixed(4)} ${c.title?.slice(0, 80)}`);
    }
  }

  // 6. ANN with nativeRewrites (if any)
  if (plan.nativeRewrites && plan.nativeRewrites.length > 0) {
    console.log("\n=== ANN (nativeRewrites) ===");
    const annNative = await annSearch(plan.nativeRewrites, 20, libraryId);
    const annApo = annNative.filter((c) => c.title?.toLowerCase().includes("apoferritin"));
    console.log(`Total: ${annNative.length}, Apoferritin: ${annApo.length}`);
    for (const c of annApo.slice(0, 5)) {
      console.log(`  [${c.strategy}] rrf=${c.rrfScore.toFixed(4)} ${c.title?.slice(0, 80)}`);
    }
  }

  // 7. ANN with English rewrites
  console.log("\n=== ANN (English rewrites) ===");
  const annEn = await annSearch(plan.rewrites, 20, libraryId);
  const annEnApo = annEn.filter((c) => c.title?.toLowerCase().includes("apoferritin"));
  console.log(`Total: ${annEn.length}, Apoferritin: ${annEnApo.length}`);
  for (const c of annEnApo.slice(0, 5)) {
    console.log(`  [${c.strategy}] rrf=${c.rrfScore.toFixed(4)} ${c.title?.slice(0, 80)}`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
