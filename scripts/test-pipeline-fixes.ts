/**
 * Test the online search pipeline fixes (2026-04-09).
 *
 * Tests:
 * 1. Domain routing: Planner outputs domain, filterProvidersByDomain works
 * 2. Defuddle extraction: HTTP + Defuddle extracts content from OA publishers
 * 3. Selector junk cleanup: EXTRACT_FN junk removal pattern works
 *
 * Usage:
 *   npx tsx scripts/test-pipeline-fixes.ts
 *   npx tsx scripts/test-pipeline-fixes.ts domain     # only domain routing
 *   npx tsx scripts/test-pipeline-fixes.ts defuddle   # only Defuddle extraction
 */

import { filterProvidersByDomain } from "@/Lib/DomainProviderMatrix";
import { extractHtmlViaHttp } from "@/Lib/HtmlContentExtractor";
import type { QueryDomain } from "@/Types/Query";

const args = process.argv.slice(2);
const runAll = args.length === 0;
const runDomain = runAll || args.includes("domain");
const runDefuddle = runAll || args.includes("defuddle");

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string): void {
  if (condition) {
    console.log(`  ✅ ${label}`);
    passed++;
  } else {
    console.log(`  ❌ ${label}`);
    failed++;
  }
}

// ── Test 1: Domain provider filtering ──

async function testDomainRouting(): Promise<void> {
  console.log("\n═══ Test 1: Domain Provider Routing ═══\n");

  // Mock provider list (matches real config shape)
  const providers = [
    { provider: "semantic_scholar", enabled: true },
    { provider: "crossref", enabled: true },
    { provider: "openalex", enabled: true },
    { provider: "pubmed", enabled: true },
    { provider: "arxiv", enabled: true },
    { provider: "arxiv_browser", enabled: true },
    { provider: "biorxiv", enabled: true },
    { provider: "core", enabled: true },
    { provider: "google_scholar", enabled: true },
  ];

  // Biomedical query: arXiv should be excluded
  const biomedFiltered = filterProvidersByDomain(providers, "biomedical");
  const biomedNames = biomedFiltered.map((p) => p.provider);
  assert(!biomedNames.includes("arxiv"), "biomedical: arXiv excluded");
  assert(!biomedNames.includes("arxiv_browser"), "biomedical: arXiv browser excluded");
  assert(biomedNames.includes("pubmed"), "biomedical: PubMed included");
  assert(biomedNames.includes("semantic_scholar"), "biomedical: S2 included (universal)");
  assert(biomedNames.includes("biorxiv"), "biomedical: bioRxiv included (0.5 >= 0.3)");

  // CS/Math query: PubMed and bioRxiv should be excluded
  const csFiltered = filterProvidersByDomain(providers, "cs_math");
  const csNames = csFiltered.map((p) => p.provider);
  assert(csNames.includes("arxiv"), "cs_math: arXiv included");
  assert(!csNames.includes("pubmed"), "cs_math: PubMed excluded");
  assert(!csNames.includes("biorxiv"), "cs_math: bioRxiv excluded");
  assert(csNames.includes("openalex"), "cs_math: OpenAlex included (universal)");

  // Interdisciplinary: everything with weight >= 0.3 included
  const interFiltered = filterProvidersByDomain(providers, "interdisciplinary");
  const interNames = interFiltered.map((p) => p.provider);
  assert(interNames.includes("arxiv"), "interdisciplinary: arXiv included (0.5)");
  assert(interNames.includes("pubmed"), "interdisciplinary: PubMed included (0.5)");
  assert(interNames.includes("biorxiv"), "interdisciplinary: bioRxiv included (0.3)");

  // undefined domain: no filtering
  const noFilter = filterProvidersByDomain(providers, undefined);
  assert(noFilter.length === providers.length, "undefined domain: all providers included");

  // Physics: PubMed and bioRxiv excluded
  const physicsFiltered = filterProvidersByDomain(providers, "physics");
  const physicsNames = physicsFiltered.map((p) => p.provider);
  assert(!physicsNames.includes("pubmed"), "physics: PubMed excluded (0.1)");
  assert(!physicsNames.includes("biorxiv"), "physics: bioRxiv excluded (0.0)");
  assert(physicsNames.includes("arxiv"), "physics: arXiv included");

  console.log(`\n  Domain routing: ${passed} passed`);
}

// ── Test 2: Defuddle HTML extraction ──

async function testDefuddleExtraction(): Promise<void> {
  console.log("\n═══ Test 2: Defuddle HTML Extraction ═══\n");

  const testPages = [
    {
      name: "PMC (OA)",
      url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11003261/",
      contentSelector: "main",
      minWords: 500,
      minSections: 3,
    },
    {
      name: "PLOS ONE (OA)",
      url: "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0309800",
      contentSelector: "div#artText",
      minWords: 500,
      minSections: 3,
    },
    {
      name: "Nature Comms (OA)",
      url: "https://www.nature.com/articles/s41467-024-55110-3",
      contentSelector: "div.c-article-body",
      minWords: 500,
      minSections: 3,
    },
  ];

  for (const page of testPages) {
    console.log(`\n  📄 ${page.name}: ${page.url.slice(0, 60)}...`);

    // Layer 1: with contentSelector
    const t1 = Date.now();
    const result1 = await extractHtmlViaHttp(page.url, page.contentSelector);
    const ms1 = Date.now() - t1;

    if (result1 != null) {
      console.log(`    Layer 1 (selector): ${result1.wordCount} words, ${result1.sections.length} sections, ${ms1}ms`);
      assert(result1.wordCount >= page.minWords, `${page.name} Layer 1: >= ${page.minWords} words`);
      assert(result1.sections.length >= page.minSections, `${page.name} Layer 1: >= ${page.minSections} sections`);

      // Check no junk in sections
      const junkPatterns = /subscribe|log in|access through|similar content|cookie/i;
      const hasJunk = result1.sections.some(
        (s) => junkPatterns.test(s.heading) || junkPatterns.test(s.text.slice(0, 200)),
      );
      assert(!hasJunk, `${page.name} Layer 1: no junk in sections`);

      // Show first 3 section headings
      const headings = result1.sections.slice(0, 3).map((s) => s.heading);
      console.log(`    Headings: ${headings.join(" | ")}`);
    } else {
      console.log(`    Layer 1: null (HTTP fetch failed or content too short)`);
      assert(false, `${page.name} Layer 1: extraction succeeded`);
    }

    // Layer 2: without contentSelector (generic)
    const t2 = Date.now();
    const result2 = await extractHtmlViaHttp(page.url);
    const ms2 = Date.now() - t2;

    if (result2 != null) {
      console.log(`    Layer 2 (generic): ${result2.wordCount} words, ${result2.sections.length} sections, ${ms2}ms`);
      assert(result2.wordCount >= page.minWords, `${page.name} Layer 2: >= ${page.minWords} words`);
    } else {
      console.log(`    Layer 2: null`);
      // Layer 2 failure is acceptable for some publishers (JS-heavy)
    }
  }
}

// ── Main ──

async function main(): Promise<void> {
  console.log("🧪 Testing online search pipeline fixes (2026-04-09)\n");

  if (runDomain) await testDomainRouting();
  if (runDefuddle) await testDefuddleExtraction();

  console.log(`\n${"═".repeat(50)}`);
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log(`${"═".repeat(50)}\n`);

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
