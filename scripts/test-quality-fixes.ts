import "dotenv/config";
/**
 * Targeted tests for the 4 quality fixes.
 * Run: set -a && source .env && set +a && npx tsx scripts/test-quality-fixes.ts
 */

import { updateSettings, getSettings } from "@/Services/Settings";
import { readFileSync } from "node:fs";

// Load preset to initialize settings
const preset = JSON.parse(readFileSync("presets/high_quality.json", "utf-8"));
if (preset.onlineSearch?.searchProviders) {
  for (const p of preset.onlineSearch.searchProviders) {
    if (p.provider === "core" && (!p.apiKey || p.apiKey === ""))
      p.apiKey = process.env["CORE_API_KEY"] ?? "";
    if (p.provider === "semantic_scholar" && (!p.apiKey || p.apiKey === ""))
      p.apiKey = process.env["S2_API_KEY"] ?? "";
  }
}
if (preset.onlineSearch?.pdfSourceProviders) {
  for (const p of preset.onlineSearch.pdfSourceProviders) {
    if (p.provider === "unpaywall" && (!p.email || p.email === ""))
      p.email = process.env["UNPAYWALL_EMAIL"] ?? "";
  }
}
const llmKey = process.env["LLM_API_KEY"];
if (llmKey && llmKey.length > 0 && preset.llm) {
  for (const role of ["planner", "classifier", "answer"]) {
    const cfg = preset.llm[role];
    if (cfg && (!cfg.apiKey || cfg.apiKey === "")) cfg.apiKey = llmKey;
  }
}
updateSettings(preset);

const PASS = "✅";
const FAIL = "❌";
const WARN = "⚠️";

// ─────────────────────────────────────────────────
// Test 1: Chinese → English query planning (Issue 2)
// ─────────────────────────────────────────────────
async function testChineseToEnglish(): Promise<void> {
  console.log("\n" + "═".repeat(60));
  console.log("TEST 1: Chinese → English query planning (Issue 2)");
  console.log("═".repeat(60));

  const { planQuery } = await import("@/Services/Query/QueryPlanner");
  const question = "大语言模型的安全对齐技术有哪些主要方法？RLHF、DPO、Constitutional AI 等方法各有什么优缺点？";
  console.log(`Input: ${question}\n`);

  const plan = await planQuery(question);

  console.log("cleanedQuestion:", plan.cleanedQuestion);
  console.log("rewrites:", JSON.stringify(plan.rewrites, null, 2));
  console.log("keyphrases:", JSON.stringify(plan.keyphrases, null, 2));
  console.log("keywords:", JSON.stringify(plan.keywords, null, 2));

  // Check: rewrites should be English
  const hasChineseRewrite = plan.rewrites.some((r) => /[\u4e00-\u9fff]/.test(r));
  const hasChineseKeyphrase = plan.keyphrases.some((k) => /[\u4e00-\u9fff]/.test(k));
  const hasChineseKeyword = plan.keywords.some((k) => /[\u4e00-\u9fff]/.test(k));

  console.log(`\nResults:`);
  console.log(`  rewrites in English:   ${hasChineseRewrite ? FAIL + " contains Chinese" : PASS}`);
  console.log(`  keyphrases in English: ${hasChineseKeyphrase ? FAIL + " contains Chinese" : PASS}`);
  console.log(`  keywords in English:   ${hasChineseKeyword ? FAIL + " contains Chinese" : PASS}`);

  // Check: cleanedQuestion should preserve Chinese
  const cleanedHasChinese = /[\u4e00-\u9fff]/.test(plan.cleanedQuestion);
  console.log(`  cleanedQ preserves CN: ${cleanedHasChinese ? PASS : WARN + " no Chinese in cleanedQuestion"}`);

  // Check: rewrites contain relevant terms
  const relevantTerms = ["alignment", "RLHF", "DPO", "safety", "language model", "constitutional"];
  const foundTerms = relevantTerms.filter((t) =>
    plan.rewrites.some((r) => r.toLowerCase().includes(t.toLowerCase())),
  );
  console.log(`  relevant terms found:  ${foundTerms.length}/${relevantTerms.length} (${foundTerms.join(", ")})`);
}

// ─────────────────────────────────────────────────
// Test 2: arXiv browser search (Issue 3)
// ─────────────────────────────────────────────────
async function testArxivBrowser(): Promise<void> {
  console.log("\n" + "═".repeat(60));
  console.log("TEST 2: arXiv browser search (Issue 3)");
  console.log("═".repeat(60));

  const { searchArxivBrowser } = await import("@/Providers/Search/ArXivBrowser");
  const query = "quantum error correction surface codes superconducting qubits";
  console.log(`Query: "${query}"\n`);

  const t = Date.now();
  const results = await searchArxivBrowser(query, 10, 30000);
  const elapsed = Date.now() - t;

  console.log(`Results: ${results.length} papers in ${elapsed}ms\n`);

  for (const [i, r] of results.entries()) {
    const hasTitle = r.title.length > 0;
    const hasAuthors = r.authors.length > 0;
    const hasSummary = r.summary.length > 0;
    const hasId = r.arxivId.length > 0;
    const hasPdf = r.pdfUrl != null;

    const status = hasTitle && hasAuthors && hasSummary && hasId && hasPdf ? PASS : FAIL;
    console.log(
      `  ${status} #${i + 1}: "${r.title.slice(0, 60)}"` +
        `\n       id=${r.arxivId.slice(-12)} authors=${r.authors.length} abstract=${r.summary.length}ch` +
        `${r.doi ? ` doi=${r.doi}` : ""}` +
        `${r.journalRef ? ` journal=${r.journalRef.slice(0, 30)}` : ""}`,
    );
  }

  const allParsed = results.every(
    (r) => r.title.length > 0 && r.authors.length > 0 && r.summary.length > 0,
  );
  console.log(`\n  Overall: ${allParsed ? PASS + " all entries parsed" : FAIL + " some entries incomplete"}`);
}

// ─────────────────────────────────────────────────
// Test 3: Document type filtering (Issue 4)
// ─────────────────────────────────────────────────
async function testTypeFiltering(): Promise<void> {
  console.log("\n" + "═".repeat(60));
  console.log("TEST 3: Document type filtering (Issue 4)");
  console.log("═".repeat(60));

  // 3a. OpenAlex — Q2 (AlphaFold): should NOT return PDB data entries
  console.log("\n--- 3a. OpenAlex: AlphaFold query (was returning PDB data) ---");
  const { searchOpenAlex } = await import("@/Providers/Search/OpenAlex");
  const oaResults = await searchOpenAlex("AlphaFold2 protein structure prediction de novo design", 20);
  console.log(`  Results: ${oaResults.length}`);

  // Check for PDB-like entries (titles with "PDB" or very short titles that are data entries)
  const pdbLike = oaResults.filter(
    (r) =>
      r.title.toLowerCase().includes("pdb") ||
      r.title.match(/^\d{4}[A-Za-z]?$/) || // PDB IDs like "1ABC"
      r.title.toLowerCase().startsWith("crystal structure of"),
  );
  console.log(
    `  PDB-like entries: ${pdbLike.length} ${pdbLike.length === 0 ? PASS : FAIL}`,
  );
  if (pdbLike.length > 0) {
    for (const p of pdbLike.slice(0, 3)) console.log(`    - "${p.title.slice(0, 80)}"`);
  }

  // Show sample titles
  console.log("  Sample titles:");
  for (const r of oaResults.slice(0, 5)) {
    console.log(`    "${r.title.slice(0, 80)}"`);
  }

  // 3b. CrossRef — Q4 (GLP-1): should NOT return peer review records
  console.log("\n--- 3b. CrossRef: GLP-1 query (was returning peer reviews) ---");
  const { searchCrossRef } = await import("@/Providers/Search/CrossRef");
  const crResults = await searchCrossRef("GLP-1 receptor agonists semaglutide cardiovascular renal benefits", 20);
  console.log(`  Results: ${crResults.length}`);

  const peerReviews = crResults.filter(
    (r) =>
      r.title.some((t) => t.toLowerCase().includes("peer review")) ||
      r.title.some((t) => t.toLowerCase().startsWith("review of ")),
  );
  console.log(
    `  Peer review entries: ${peerReviews.length} ${peerReviews.length === 0 ? PASS : WARN + " (may be real review articles)"}`,
  );

  console.log("  Sample titles:");
  for (const r of crResults.slice(0, 5)) {
    console.log(`    "${(r.title[0] ?? "Untitled").slice(0, 80)}"`);
  }

  // 3c. PubMed (Europe PMC) — basic check
  console.log("\n--- 3c. PubMed: basic type filter check ---");
  const { searchPubMed } = await import("@/Providers/Search/PubMed");
  const pmResults = await searchPubMed("AlphaFold protein structure prediction", 10);
  console.log(`  Results: ${pmResults.length} ${pmResults.length > 0 ? PASS : FAIL}`);
  for (const r of pmResults.slice(0, 3)) {
    console.log(`    "${r.title.slice(0, 80)}" [${r.source}]`);
  }
}

// ─────────────────────────────────────────────────
// Test 4: Springer URL blacklist (Issue 5)
// ─────────────────────────────────────────────────
async function testSpringerBlacklist(): Promise<void> {
  console.log("\n" + "═".repeat(60));
  console.log("TEST 4: Springer URL blacklist (Issue 5)");
  console.log("═".repeat(60));

  const { headCheckPdfUrl } = await import("@/Providers/Download/FetchDownload");

  const testUrls = [
    {
      url: "https://link.springer.com/content/pdf/10.1007/s00521-024-09876-w.pdf",
      expected: false,
      label: "Springer PDF (should be blocked)",
    },
    {
      url: "https://arxiv.org/pdf/2305.06769",
      expected: true,
      label: "arXiv PDF (should pass)",
    },
    {
      url: "https://link.springer.com/article/10.1007/s00521-024-09876-w",
      expected: false,
      label: "Springer article (should be blocked)",
    },
  ];

  for (const { url, expected, label } of testUrls) {
    const t = Date.now();
    const result = await headCheckPdfUrl(url);
    const elapsed = Date.now() - t;
    const passed = result === expected;
    console.log(
      `  ${passed ? PASS : FAIL} ${label}` +
        `\n       url=${url.slice(0, 70)}` +
        `\n       result=${result} expected=${expected} (${elapsed}ms)`,
    );
  }
}

// ─────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────
async function main(): Promise<void> {
  console.log("Testing 4 quality fixes...\n");

  const tests = process.argv[2];
  if (tests === undefined || tests === "all") {
    await testChineseToEnglish();
    await testArxivBrowser();
    await testTypeFiltering();
    await testSpringerBlacklist();
  } else {
    for (const t of tests.split(",")) {
      switch (t.trim()) {
        case "1":
        case "chinese":
          await testChineseToEnglish();
          break;
        case "2":
        case "arxiv":
          await testArxivBrowser();
          break;
        case "3":
        case "filter":
          await testTypeFiltering();
          break;
        case "4":
        case "springer":
          await testSpringerBlacklist();
          break;
      }
    }
  }

  // Close browser if opened
  try {
    const { closeBrowser } = await import("@/Lib/Browser");
    await closeBrowser();
  } catch {
    // browser module may not have been loaded
  }

  console.log("\n" + "═".repeat(60));
  console.log("All tests complete.");
  console.log("═".repeat(60));
}

main().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
