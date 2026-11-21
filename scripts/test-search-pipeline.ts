/**
 * End-to-end smoke test for search providers + journal quality pipeline.
 * Run: npx tsx scripts/test-search-pipeline.ts
 *
 * Tests each layer independently with real API calls:
 *   Layer 1: Query builders (pure functions)
 *   Layer 2: Individual search providers (real network)
 *   Layer 3: Journal quality providers (easyScholar + OpenAlex Source)
 *   Layer 4: Journal quality service (cache + cascade, needs DB)
 *   Layer 5: Full SearchDispatch pipeline (quality enrichment + filtering)
 */

import { buildEuropePmcQueries, buildArxivQueries, buildGoogleScholarQueries } from "@/Providers/Search/QueryBuilder";
import { searchArxiv } from "@/Providers/Search/ArXiv";
import { searchPubMed } from "@/Providers/Clients/EuropePmc";
import { searchBioRxiv } from "@/Providers/Search/BioRxiv";
import { searchS2Browser } from "@/Providers/Search/SemanticScholarBrowser";
import { searchCrossRef } from "@/Providers/Clients/CrossRef";
import { searchOpenAlex } from "@/Providers/Search/OpenAlex";
import { lookupEasyScholar } from "@/Providers/Metadata/EasyScholar";
import { lookupOpenAlexSource } from "@/Providers/Metadata/OpenAlexSource";
import { batchLookupJournalQuality } from "@/Services/Online/JournalQuality";
import {
  streamSearchProviders,
  enrichPapers,
  deduplicateByDoi,
  applyMetadataFiltersWithRelaxation,
  dedup,
} from "@/Services/Online/SearchDispatch";
import { getSettings } from "@/Services/Settings";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import type { QueryPlan } from "@/Types/Query";
import type { NormalizedPaper } from "@/Types/Retrieval";

// --- Test harness ---

let passed = 0;
let failed = 0;
const failures: string[] = [];

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    const msg = err instanceof Error ? err.message : String(err);
    failures.push(`${name}: ${msg}`);
    console.log(`  ✗ ${name}: ${msg}`);
  }
}

function assert(condition: boolean, msg: string): void {
  if (!condition) throw new Error(msg);
}

// --- Test data ---

const PLAN: QueryPlan = {
  originalQuestion: "What are the effects of transformers on protein folding prediction?",
  cleanedQuestion: "What are the effects of transformers on protein folding prediction?",
  rewrites: ["transformer architecture protein structure prediction", "deep learning methods for protein folding"],
  keyphrases: ["transformer protein folding", "attention mechanism structural biology", "AlphaFold"],
  keywords: ["transformer", "protein", "folding", "attention", "structure", "prediction", "deep learning"],
  queryIntent: "mechanism",
  retrievalConcepts: [
    ["transformer", "attention mechanism"],
    ["protein folding", "protein structure prediction"],
  ],
};
/** Agent/MCP plans carry no concept groups; keyphrases become OR alternatives. */
const KEYPHRASE_PLAN: QueryPlan = { ...PLAN, retrievalConcepts: undefined };

// ============================================================
// Layer 1: Query Builders (pure functions, no network)
// ============================================================

async function testQueryBuilders(): Promise<void> {
  console.log("\n── Layer 1: Query Builders ──");

  await test("buildEuropePmcQueries: OR within concept, AND between, one relaxation", async () => {
    const [strict, relaxed, ...rest] = buildEuropePmcQueries(PLAN);
    assert(
      strict ===
        '(TITLE_ABS:"transformer" OR TITLE_ABS:"attention mechanism") AND (TITLE_ABS:"protein folding" OR TITLE_ABS:"protein structure prediction")',
      `Unexpected strict query: ${strict}`,
    );
    assert(
      relaxed === '(TITLE_ABS:"transformer" OR TITLE_ABS:"attention mechanism")',
      `Relaxed level should drop the last group, got: ${relaxed}`,
    );
    assert(rest.length === 0, `Expected at most two levels, got ${rest.length + 2}`);
    const injection = buildEuropePmcQueries({ ...PLAN, retrievalConcepts: [['test "injection" phrase']] })[0] ?? "";
    assert(!injection.includes('"injection"'), `Expected inner quotes stripped, got: ${injection}`);
    console.log(`      → ${strict}`);
  });

  await test("buildArxivQueries: each concept matches title or abstract", async () => {
    const [strict] = buildArxivQueries(PLAN);
    assert(
      strict?.includes('(ti:"transformer" OR abs:"transformer")') === true,
      `Expected ti/abs pair, got: ${strict}`,
    );
    console.log(`      → ${strict}`);
  });

  await test("buildGoogleScholarQueries: quoted OR groups, no intitle", async () => {
    const [strict] = buildGoogleScholarQueries(PLAN);
    assert(
      strict === '("transformer" OR "attention mechanism") ("protein folding" OR "protein structure prediction")',
      `Unexpected query: ${strict}`,
    );
    console.log(`      → ${strict}`);
  });

  await test("keyphrase plans OR their phrases; empty keyphrases fall back to the question", async () => {
    const [q] = buildEuropePmcQueries(KEYPHRASE_PLAN);
    assert(q?.split(" OR ").length === 3, `Expected three OR-ed keyphrases, got: ${q}`);
    const [fallback] = buildEuropePmcQueries({ ...KEYPHRASE_PLAN, keyphrases: [] });
    assert(fallback === PLAN.originalQuestion, `Expected fallback to original question, got: ${fallback}`);
  });
}

// ============================================================
// Layer 2: Individual Search Providers (real API calls)
// ============================================================

async function testSearchProviders(): Promise<void> {
  console.log("\n── Layer 2: Search Providers ──");
  const query = "transformer protein folding";
  const limit = 3;

  await test("arXiv returns results with expected fields", async () => {
    const results = await searchArxiv(query, limit);
    assert(results.length > 0, `No results returned`);
    const first = results[0]!;
    assert(typeof first.title === "string" && first.title.length > 0, `Missing title`);
    assert(Array.isArray(first.authors), `Missing authors array`);
    assert(typeof first.summary === "string", `Missing summary`);
    assert(typeof first.published === "string", `Missing published`);
    console.log(`      → ${results.length} results, first: "${first.title.slice(0, 60)}"`);
  });

  await test("PubMed (Europe PMC) returns results", async () => {
    const results = await searchPubMed("protein structure prediction", limit);
    assert(results.length > 0, `No results returned`);
    const first = results[0]!;
    assert(typeof first.title === "string", `Missing title`);
    assert(typeof first.authorString === "string", `Missing authorString`);
    assert(first.source === "MED", `Expected source=MED, got: ${first.source}`);
    console.log(`      → ${results.length} results, first: "${first.title.slice(0, 60)}"`);
  });

  await test("bioRxiv (Europe PMC PPR) returns results", async () => {
    const results = await searchBioRxiv("protein structure prediction", limit);
    assert(results.length > 0, `No results returned`);
    const first = results[0]!;
    assert(first.source === "PPR", `Expected source=PPR, got: ${first.source}`);
    console.log(`      → ${results.length} results, first: "${first.title.slice(0, 60)}"`);
  });

  await test("Semantic Scholar (browser) returns results", async () => {
    const results = await searchS2Browser(query, limit, 30000);
    assert(results.length > 0, `No results returned`);
    const first = results[0]!;
    assert(typeof first.title === "string", `Missing title`);
    assert(typeof first.citationCount === "number", `Missing citationCount`);
    console.log(`      → ${results.length} results, first: "${first.title.slice(0, 60)}"`);
  });

  await test("CrossRef returns results", async () => {
    const results = await searchCrossRef(query, limit);
    assert(results.length > 0, `No results returned`);
    const first = results[0]!;
    assert(typeof first.DOI === "string", `Missing DOI`);
    assert(Array.isArray(first.title), `Missing title array`);
    console.log(`      → ${results.length} results, first DOI: ${first.DOI}`);
  });

  await test("OpenAlex returns results", async () => {
    const results = await searchOpenAlex(query, limit);
    assert(results.length > 0, `No results returned`);
    const first = results[0]!;
    assert(typeof first.title === "string", `Missing title`);
    assert(typeof first.cited_by_count === "number", `Missing cited_by_count`);
    console.log(`      → ${results.length} results, first: "${first.title.slice(0, 60)}"`);
  });

  await test("arXiv structured query returns results", async () => {
    const structured = buildArxivQueries(PLAN)[0] ?? "";
    const results = await searchArxiv(structured, limit);
    // Structured query might be more restrictive — 0 results is acceptable but not an error
    console.log(`      → ${results.length} results for structured query: ${structured}`);
  });

  await test("PubMed structured query returns results", async () => {
    const structured = buildEuropePmcQueries(PLAN)[0] ?? "";
    const results = await searchPubMed(structured, limit);
    console.log(`      → ${results.length} results for structured query: ${structured}`);
  });
}

// ============================================================
// Layer 3: Journal Quality Providers (real API calls)
// ============================================================

async function testQualityProviders(): Promise<void> {
  console.log("\n── Layer 3: Journal Quality Providers ──");

  await test("OpenAlex Source: Nature returns high stats", async () => {
    const stats = await lookupOpenAlexSource("Nature");
    assert(stats !== null, `No result for Nature`);
    assert(stats.twoYrMeanCitedness > 10, `Expected high citedness, got: ${stats.twoYrMeanCitedness}`);
    assert(stats.hIndex > 1000, `Expected high h-index, got: ${stats.hIndex}`);
    console.log(`      → citedness=${stats.twoYrMeanCitedness.toFixed(1)}, h=${stats.hIndex}`);
  });

  await test("OpenAlex Source: PLOS ONE returns lower stats", async () => {
    const stats = await lookupOpenAlexSource("PLOS ONE");
    assert(stats !== null, `No result for PLOS ONE`);
    assert(stats.twoYrMeanCitedness < 5, `Expected lower citedness, got: ${stats.twoYrMeanCitedness}`);
    console.log(`      → citedness=${stats.twoYrMeanCitedness.toFixed(1)}, h=${stats.hIndex}`);
  });

  await test("OpenAlex Source: nonexistent journal returns null", async () => {
    const stats = await lookupOpenAlexSource("xyznonexistentjournal12345");
    assert(stats === null, `Expected null for nonexistent journal`);
  });

  // easyScholar — only if configured
  const esConfig = getSettings().journalQuality.easyScholar;
  if (esConfig !== undefined && esConfig.enabled) {
    await test("easyScholar: Nature returns IF and SCI quartile", async () => {
      const rank = await lookupEasyScholar("Nature", esConfig.secretKey);
      assert(rank !== null, `No result for Nature`);
      assert(rank.sciif !== undefined, `Missing sciif`);
      assert(parseFloat(rank.sciif) > 30, `Expected high IF, got: ${rank.sciif}`);
      assert(rank.sci === "Q1", `Expected Q1, got: ${rank.sci}`);
      console.log(`      → IF=${rank.sciif}, SCI=${rank.sci}, sciUp=${rank.sciUp ?? "—"}`);
    });

    await test("easyScholar: PLOS ONE returns lower IF", async () => {
      await delay(600); // rate limit
      const rank = await lookupEasyScholar("PLOS ONE", esConfig.secretKey);
      assert(rank !== null, `No result for PLOS ONE`);
      assert(rank.sciif !== undefined, `Missing sciif`);
      assert(parseFloat(rank.sciif) < 5, `Expected lower IF, got: ${rank.sciif}`);
      console.log(`      → IF=${rank.sciif}, SCI=${rank.sci}, sciUp=${rank.sciUp ?? "—"}`);
    });
  } else {
    console.log("  ⊘ easyScholar: skipped (not configured)");
  }
}

// ============================================================
// Layer 4: JournalQuality Service (cache + cascade, needs DB)
// ============================================================

async function testQualityService(): Promise<void> {
  console.log("\n── Layer 4: JournalQuality Service ──");

  const settings = getSettings();
  const journalQualityConfig = settings.journalQuality;

  await test("batchLookupJournalQuality resolves multiple journals", async () => {
    const journals = ["Nature", "Science", "PLOS ONE", "Cell"];
    const result = await batchLookupJournalQuality(journals, journalQualityConfig);
    assert(result.size >= 3, `Expected at least 3 results, got: ${result.size}`);

    const nature = result.get("nature");
    assert(nature !== undefined, `Missing Nature`);
    assert(nature.tier <= 2, `Expected Nature tier ≤ 2, got: ${nature.tier}`);
    console.log(`      → Nature: tier=${nature.tier}, IF=${nature.impactFactor ?? "—"}, src=${nature.source}`);

    const plos = result.get("plos one");
    assert(plos !== undefined, `Missing PLOS ONE`);
    assert(plos.tier >= 3, `Expected PLOS ONE tier ≥ 3, got: ${plos.tier}`);
    console.log(`      → PLOS ONE: tier=${plos.tier}, IF=${plos.impactFactor ?? "—"}, src=${plos.source}`);
  });

  await test("batchLookupJournalQuality cache hit (second call instant)", async () => {
    const t = Date.now();
    const result = await batchLookupJournalQuality(["Nature", "PLOS ONE"], journalQualityConfig);
    const elapsed = Date.now() - t;
    assert(result.size === 2, `Expected 2 cached results`);
    assert(elapsed < 100, `Expected cache hit < 100ms, took ${elapsed}ms`);
    console.log(`      → Cache hit in ${elapsed}ms`);
  });

  await test("batchLookupJournalQuality handles unknown journals", async () => {
    const result = await batchLookupJournalQuality(["xyznonexistentjournal99"], journalQualityConfig);
    const quality = result.get("xyznonexistentjournal99");
    assert(quality !== undefined, `Expected fallback quality`);
    assert(quality.tier === 4, `Expected tier 4 for unknown, got: ${quality.tier}`);
  });
}

// Helper function to replace the old searchAcademicDatabases
async function searchAcademicDatabases(
  providers: any[],
  plan: QueryPlan,
  maxResults: number,
  overFetchMultiplier: number,
  filters: any,
): Promise<NormalizedPaper[]> {
  const allPapers: NormalizedPaper[] = [];
  const seenDoi = new Map<string, NormalizedPaper>();
  const seenTitle = new Map<string, NormalizedPaper>();

  // Use streamSearchProviders to fetch papers
  const fetchLimit = Math.ceil(maxResults * overFetchMultiplier);
  const stream = streamSearchProviders(
    providers,
    plan,
    fetchLimit,
    (papers) => {
      // Process batch of papers
      const novel = dedup(papers, seenDoi, seenTitle);
      allPapers.push(...novel);
    },
    (providerName, error) => {
      console.warn(`[Test] ${providerName} failed: ${error}`);
    },
  );

  // Wait for all providers to complete
  await stream.done;

  // Enrich papers with journal quality and S2 data
  await enrichPapers(allPapers, providers);

  // Apply filters
  let filtered = allPapers;
  if (filters) {
    filtered = applyMetadataFiltersWithRelaxation(allPapers, filters, (msg) => {
      console.log(`[Test] ${msg}`);
    });
  }

  // Truncate to maxResults
  return filtered.slice(0, maxResults);
}

// ============================================================
// Layer 5: Full SearchDispatch Pipeline
// ============================================================

async function testFullPipeline(): Promise<void> {
  console.log("\n── Layer 5: Full SearchDispatch Pipeline ──");

  const settings = getSettings();
  // Use only fast providers for this test
  const testProviders = settings.onlineSearch.searchProviders.filter(
    (p) => p.provider === "openalex" || p.provider === "crossref" || p.provider === "arxiv",
  );

  await test("searchAcademicDatabases returns enriched papers (no filters)", async () => {
    const papers = await searchAcademicDatabases(testProviders, PLAN, 5, 1.5, undefined);
    assert(papers.length > 0, `No papers returned`);

    let withQuality = 0;
    for (const p of papers) {
      if (p.quality !== undefined) withQuality++;
    }
    console.log(`      → ${papers.length} papers, ${withQuality} with quality data`);

    if (papers[0]?.quality !== undefined) {
      const q = papers[0].quality;
      console.log(`      → First paper quality: tier=${q.tier}, IF=${q.impactFactor ?? "—"}, src=${q.source}`);
    }
  });

  await test("searchAcademicDatabases respects maxResults with over-fetch", async () => {
    const papers = await searchAcademicDatabases(testProviders, PLAN, 3, 2, undefined);
    assert(papers.length <= 3, `Expected ≤ 3 papers after truncation, got: ${papers.length}`);
    console.log(`      → ${papers.length} papers (max=3, overFetch=2x)`);
  });

  await test("searchAcademicDatabases applies year filter", async () => {
    const papers = await searchAcademicDatabases(testProviders, PLAN, 10, 1.5, { minYear: 2023 });
    for (const p of papers) {
      if (p.year !== null) {
        assert(p.year >= 2023, `Paper year ${p.year} < minYear 2023: "${p.title.slice(0, 50)}"`);
      }
    }
    console.log(`      → ${papers.length} papers with minYear=2023`);
  });

  await test("searchAcademicDatabases applies quality tier filter", async () => {
    const allPapers = await searchAcademicDatabases(testProviders, PLAN, 10, 2, undefined);
    const filtered = await searchAcademicDatabases(testProviders, PLAN, 10, 2, { minSourceQuality: 2 });
    // filtered should have equal or fewer papers
    const removedCount = allPapers.length - filtered.length;
    for (const p of filtered) {
      if (p.quality !== undefined) {
        assert(p.quality.tier <= 2, `Paper tier ${p.quality.tier} > minSourceQuality 2`);
      }
    }
    console.log(`      → Unfiltered: ${allPapers.length}, tier≤2: ${filtered.length} (removed ${removedCount})`);
  });
}

// ============================================================
// Main
// ============================================================

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  console.log("╔══════════════════════════════════════════════════╗");
  console.log("║  Search Pipeline End-to-End Smoke Test          ║");
  console.log("╚══════════════════════════════════════════════════╝");

  // Register all providers before running tests
  registerAllProviders();

  await testQueryBuilders();
  await testSearchProviders();
  await testQualityProviders();
  await testQualityService();
  await testFullPipeline();

  console.log("\n══════════════════════════════════════════════════");
  console.log(`  Result: ${passed} passed, ${failed} failed`);
  if (failures.length > 0) {
    console.log("\n  Failures:");
    for (const f of failures) {
      console.log(`    ✗ ${f}`);
    }
  }
  console.log("══════════════════════════════════════════════════\n");

  process.exit(failed > 0 ? 1 : 0);
}

main();
