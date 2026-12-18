/**
 * E2E test: FullText extraction → ingestFromFullText → embedding
 *
 * Tests the complete new pipeline path:
 *   1. tryExtractFullText (HTML scraping or API)
 *   2. ingestFromFullText (ContentRegion[] → project → SQLite)
 *   3. batchEmbedChunk (embedding → LanceDB)
 *
 * Usage:
 *   npx tsx scripts/test-fulltext-e2e.ts                    # test all
 *   npx tsx scripts/test-fulltext-e2e.ts plos elsevier_api  # test specific
 *
 * Prerequisites: DB initialized, vLLM Embedding (:8080) running
 */

import "dotenv/config";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import { tryExtractFullText } from "@/Providers/FullText";
import { convertToContentRegions } from "@/Providers/FullText/Types";
import { ingestFromFullText } from "@/Services/Ingestion/Ingestion";
import { batchEmbedChunk } from "@/Services/Ingestion/EmbeddingWriter";
import { markWorksEmbedded } from "@/Services/Ingestion/IngestionRepository";
import { resolvePdfUrl } from "@/Services/Online/PdfSourceDispatch";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextProviderConfig, FullTextGlobalConfig } from "@/Types/ProviderSettings";
import { mkdirSync, existsSync, readFileSync } from "node:fs";

// ── Test cases ──

interface TestCase {
  id: string;
  name: string;
  paper: NormalizedPaper;
  /** "fulltext" = FullText layer, "pdf" = PdfSource → Download path */
  path?: "fulltext" | "pdf";
}

const TEST_CASES: TestCase[] = [
  {
    id: "plos",
    name: "PLOS ONE (HTML scraping)",
    paper: {
      doi: "10.1371/journal.pone.0309800",
      title: "The role of mental health in nursing",
      authors: ["Test Author"],
      year: 2024,
      citationCount: 0,
      isRetracted: false,
      pdfUrl: null,
      landingPageUrl: "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0309800",
      publisherDomain: "plos.org",
      journal: "PLOS ONE",
      abstract: null,
    },
  },
  {
    id: "arxiv",
    name: "arXiv → ar5iv (HTML rewrite)",
    paper: {
      doi: null,
      title: "Selective Attention Improves Transformer",
      authors: ["Test Author"],
      year: 2024,
      citationCount: 0,
      isRetracted: false,
      pdfUrl: null,
      landingPageUrl: "https://arxiv.org/abs/2410.02703",
      publisherDomain: "arxiv.org",
      journal: null,
      abstract: null,
    },
  },
  {
    id: "elsevier_api",
    name: "Elsevier API (ScienceDirect)",
    paper: {
      doi: "10.1016/j.cell.2024.01.001",
      title: "Gut-liver axis calibrates intestinal stem cell fitness",
      authors: ["Kim, Girak"],
      year: 2024,
      citationCount: 0,
      isRetracted: false,
      pdfUrl: null,
      landingPageUrl: "https://www.sciencedirect.com/science/article/pii/S0092867424000035",
      publisherDomain: "sciencedirect.com",
      journal: "Cell",
      abstract: null,
    },
  },
  {
    id: "springer_api",
    name: "Springer Nature OA API",
    paper: {
      doi: "10.1038/s41467-024-55110-3",
      title: "Aza-cycloaddition of benzocyclobutenones",
      authors: ["Test Author"],
      year: 2024,
      citationCount: 0,
      isRetracted: false,
      pdfUrl: null,
      landingPageUrl: "https://www.nature.com/articles/s41467-024-55110-3",
      publisherDomain: "nature.com",
      journal: "Nature Communications",
      abstract: null,
    },
  },
  {
    id: "wiley",
    name: "Wiley (HTML scraping)",
    paper: {
      doi: "10.1002/advs.202401861",
      title: "Boosting Hypergolic Ignition Rate of Carborane",
      authors: ["Test Author"],
      year: 2024,
      citationCount: 0,
      isRetracted: false,
      pdfUrl: null,
      landingPageUrl: "https://advanced.onlinelibrary.wiley.com/doi/10.1002/advs.202401861",
      publisherDomain: "wiley.com",
      journal: "Advanced Science",
      abstract: null,
    },
  },
  {
    id: "wiley_tdm",
    name: "Wiley TDM (302 → PDF)",
    path: "pdf",
    paper: {
      doi: "10.1002/advs.202401861",
      title: "Boosting Hypergolic Ignition Rate of Carborane",
      authors: ["Test Author"],
      year: 2024,
      citationCount: 0,
      isRetracted: false,
      pdfUrl: null,
      landingPageUrl: null,
      publisherDomain: "wiley.com",
      journal: "Advanced Science",
      abstract: null,
    },
  },
];

// ── Main ──

interface TestResult {
  id: string;
  name: string;
  extraction: "success" | "fail";
  extractionMs: number;
  regions: number;
  ingestion: "success" | "fail" | "skip";
  ingestionMs: number;
  objects: number;
  embeddings: number;
  embeddingMs: number;
  error?: string;
}

async function runTest(
  tc: TestCase,
  globalConfig: FullTextGlobalConfig,
  providers: FullTextProviderConfig[],
  libraryId: string,
  doEmbed: boolean,
): Promise<TestResult> {
  const result: TestResult = {
    id: tc.id,
    name: tc.name,
    extraction: "fail",
    extractionMs: 0,
    regions: 0,
    ingestion: "skip",
    ingestionMs: 0,
    objects: 0,
    embeddings: 0,
    embeddingMs: 0,
  };

  // Step 1: Extract
  console.log(`\n  [1] Extracting full text...`);
  const t1 = Date.now();
  let fullText;
  try {
    fullText = await tryExtractFullText(tc.paper, globalConfig, providers, 1000);
  } catch (err) {
    result.error = `Extraction error: ${err instanceof Error ? err.message : String(err)}`;
    result.extractionMs = Date.now() - t1;
    return result;
  }
  result.extractionMs = Date.now() - t1;

  if (fullText == null) {
    result.error = "Extraction returned null (no strategy matched or content too short)";
    return result;
  }

  result.extraction = "success";
  const regions = convertToContentRegions(fullText);
  result.regions = regions.length;

  console.log(`      ✅ ${fullText.title.slice(0, 50)}`);
  console.log(
    `      Source: ${fullText.source} | Sections: ${fullText.sections.length} | Figures: ${fullText.figures.length}`,
  );
  console.log(`      Regions: ${regions.length} | Abstract: ${fullText.abstract.length} chars`);

  // Step 2: Ingest
  console.log(`  [2] Ingesting to SQLite...`);
  const workId = `test-ft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const t2 = Date.now();
  try {
    const ingestResult = await ingestFromFullText(
      {
        workId,
        content: fullText,
        sourceMode: "online",
        metadata: {
          title: tc.paper.title,
          doi: tc.paper.doi ?? undefined,
          authors: tc.paper.authors,
          year: tc.paper.year ?? undefined,
          journal: tc.paper.journal ?? undefined,
          sourceUrl: fullText.sourceUrl,
        },
      },
      libraryId,
    );
    result.ingestionMs = Date.now() - t2;

    if (ingestResult.isDuplicate) {
      result.ingestion = "success";
      result.error = `Duplicate (existing workId: ${ingestResult.workId})`;
      console.log(`      ⚠️  Duplicate skipped`);
      return result;
    }

    result.ingestion = "success";
    result.objects = ingestResult.objectCount;
    result.embeddings = ingestResult.pendingEmbeddings.length;
    console.log(
      `      ✅ ${ingestResult.objectCount} objects | ${ingestResult.pendingEmbeddings.length} pending embeddings`,
    );
    console.log(
      `      Timings: ${Object.entries(ingestResult.timings)
        .map(([k, v]) => `${k}=${v}ms`)
        .join(" ")}`,
    );

    // Step 3: Embed
    if (doEmbed && ingestResult.pendingEmbeddings.length > 0) {
      console.log(`  [3] Embedding ${ingestResult.pendingEmbeddings.length} views...`);
      const t3 = Date.now();
      try {
        await batchEmbedChunk(ingestResult.pendingEmbeddings);
        markWorksEmbedded([ingestResult.workId]);
        result.embeddingMs = Date.now() - t3;
        console.log(`      ✅ Embedded in ${result.embeddingMs}ms`);
      } catch (err) {
        result.embeddingMs = Date.now() - t3;
        result.error = `Embedding error: ${err instanceof Error ? err.message : String(err)}`;
        console.log(`      ❌ Embedding failed: ${result.error}`);
      }
    } else if (!doEmbed) {
      console.log(`  [3] Embedding skipped (--no-embed)`);
    }
  } catch (err) {
    result.ingestionMs = Date.now() - t2;
    result.ingestion = "fail";
    result.error = `Ingestion error: ${err instanceof Error ? err.message : String(err)}`;
    console.log(`      ❌ ${result.error}`);
  }

  return result;
}

/** Test PDF source path: resolvePdfUrl → downloadPdf → verify %PDF magic */
async function runPdfTest(tc: TestCase, settings: ReturnType<typeof getSettings>): Promise<TestResult> {
  const result: TestResult = {
    id: tc.id,
    name: tc.name,
    extraction: "fail",
    extractionMs: 0,
    regions: 0,
    ingestion: "skip",
    ingestionMs: 0,
    objects: 0,
    embeddings: 0,
    embeddingMs: 0,
  };

  // Step 1: Resolve PDF URL
  console.log(`\n  [1] resolvePdfUrl (DOI → TDM → CDN URL)...`);
  const t1 = Date.now();
  let pdfUrl: string | null;
  try {
    pdfUrl = await resolvePdfUrl(
      { pdfUrl: tc.paper.pdfUrl, doi: tc.paper.doi },
      settings.onlineSearch.pdfSourceProviders,
      headCheckPdfUrl,
    );
  } catch (err) {
    result.error = `resolvePdfUrl error: ${err instanceof Error ? err.message : String(err)}`;
    result.extractionMs = Date.now() - t1;
    return result;
  }
  result.extractionMs = Date.now() - t1;

  if (pdfUrl == null) {
    result.error = "resolvePdfUrl returned null";
    return result;
  }
  console.log(`      URL: ${pdfUrl.slice(0, 80)}...`);

  // Step 2: Download PDF
  console.log(`  [2] downloadPdf → local file...`);
  const dir = "data/test-downloads";
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const savePath = `${dir}/e2e-pdf-${tc.id}-${Date.now()}.pdf`;
  const t2 = Date.now();
  try {
    await downloadPdf(pdfUrl, savePath, settings.onlineSearch.downloadProviders);
  } catch (err) {
    result.ingestionMs = Date.now() - t2;
    result.error = `downloadPdf error: ${err instanceof Error ? err.message : String(err)}`;
    return result;
  }
  result.ingestionMs = Date.now() - t2;

  // Step 3: Verify PDF
  const buf = readFileSync(savePath);
  const magic = String.fromCharCode(...buf.slice(0, 5));
  const sizeKB = (buf.length / 1024).toFixed(0);
  const valid = magic.startsWith("%PDF");

  console.log(`      Size: ${sizeKB} KB | Magic: ${magic} | Valid: ${valid ? "✅" : "❌"}`);
  console.log(`      Saved: ${savePath}`);

  if (valid) {
    result.extraction = "success";
    result.ingestion = "success";
    result.objects = 1; // PDF file count
    result.regions = parseInt(sizeKB);
  } else {
    result.error = `Not a valid PDF (magic: "${magic}")`;
  }

  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const noEmbed = args.includes("--no-embed");
  const filterIds = args.filter((a) => !a.startsWith("--"));

  console.log("=== FullText E2E Test: Extract → Ingest → Embed ===\n");

  // Init DB
  await initializeDatabase();
  const settings = getSettings();
  // The library this run writes to; there is no current library (CITEMINE_E2E_LIBRARY overrides).
  const libraryId = process.env["CITEMINE_E2E_LIBRARY"] ?? "default";
  const globalConfig = settings.onlineSearch.fullText;
  const providers = settings.onlineSearch.fullTextProviders;

  console.log(`Library: ${libraryId}`);
  console.log(`FullText enabled: ${globalConfig.enabled}`);
  console.log(`Providers: ${providers.map((p) => `${p.provider}(${p.enabled ? "on" : "off"})`).join(", ")}`);
  console.log(`Embedding: ${noEmbed ? "SKIP" : settings.embedding.baseUrl}`);

  // Filter test cases
  const tests = filterIds.length > 0 ? TEST_CASES.filter((t) => filterIds.includes(t.id)) : TEST_CASES;

  const results: TestResult[] = [];

  for (const tc of tests) {
    console.log(`\n━━━ ${tc.name} ━━━`);
    const result =
      tc.path === "pdf"
        ? await runPdfTest(tc, settings)
        : await runTest(tc, globalConfig, providers, libraryId, !noEmbed);
    results.push(result);
  }

  // Summary
  console.log("\n\n═══ Summary ═══\n");
  console.log(
    "Test".padEnd(30) +
      "Extract".padStart(8) +
      "Regions".padStart(8) +
      "Ingest".padStart(8) +
      "Objects".padStart(8) +
      "Embed".padStart(8) +
      "  Status",
  );
  console.log("─".repeat(80));

  for (const r of results) {
    const status = r.extraction === "fail" ? "❌ Extract" : r.ingestion === "fail" ? "❌ Ingest" : "✅";
    console.log(
      r.name.slice(0, 30).padEnd(30) +
        `${r.extractionMs}ms`.padStart(8) +
        `${r.regions}`.padStart(8) +
        `${r.ingestionMs}ms`.padStart(8) +
        `${r.objects}`.padStart(8) +
        `${r.embeddingMs}ms`.padStart(8) +
        `  ${status}`,
    );
    if (r.error) console.log(`  → ${r.error}`);
  }

  const passed = results.filter((r) => r.extraction === "success" && r.ingestion === "success").length;
  console.log(`\n${passed}/${results.length} passed`);

  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
