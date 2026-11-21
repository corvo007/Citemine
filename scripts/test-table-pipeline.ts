/**
 * Test fulltext table pipeline — verifies all 3 extraction paths preserve tables.
 * Usage: npx tsx scripts/test-table-pipeline.ts
 */

import { extractHtmlViaHttp } from "@/Providers/FullText/HtmlContentExtractor";
import { extractFromApi } from "@/Providers/FullText/ApiExtractor";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { projectRegions } from "@/Lib/FullText/ObjectProjection";

// ── Test papers ──

const TEST_CASES = [
  {
    name: "Defuddle (PMC OA)",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC10802175/",
  },
  {
    name: "Springer API (JATS)",
    doi: "10.1186/s13321-024-00807-2",
    provider: "springer_api" as const,
    apiKey: process.env.SPRINGER_API_KEY ?? "",
    endpoint: "https://api.springernature.com/openaccess/jats",
  },
  {
    name: "Elsevier API (ce:)",
    doi: "10.1016/j.jconrel.2023.12.054",
    provider: "elsevier_api" as const,
    apiKey: process.env.ELSEVIER_API_KEY ?? "",
    insttoken: process.env.ELSEVIER_INSTTOKEN ?? "",
    endpoint: "https://api.elsevier.com/content/article",
  },
];

// ── Helpers ──

function analyzeMarkdown(md: string) {
  const pipeLines = (md.match(/^\|.*\|$/gm) || []).length;
  const htmlTables = (md.match(/<table/gi) || []).length;
  return { pipeLines, htmlTables };
}

function showSampleTable(md: string, maxLines = 8) {
  const lines = md.split("\n");
  const firstPipe = lines.findIndex((l) => l.trim().startsWith("|"));
  if (firstPipe >= 0) {
    console.log("  Sample pipe table:");
    const start = Math.max(0, firstPipe - 1);
    for (let i = start; i < Math.min(start + maxLines, lines.length); i++) {
      console.log("    " + lines[i]);
    }
  }
  if (md.includes("<table")) {
    const idx = md.indexOf("<table");
    console.log("  Sample HTML table (first 300 chars):");
    console.log(
      "    " +
        md
          .slice(idx, idx + 300)
          .replace(/\n/g, " ")
          .slice(0, 200),
    );
  }
}

function analyzeRegions(md: string, title: string) {
  const regions = markdownToRegions(md, new Map());
  const projected = projectRegions(regions, title, "html_api");

  const typeCounts: Record<string, number> = {};
  const viewCounts: Record<string, number> = {};
  for (const p of projected) {
    typeCounts[p.objectType] = (typeCounts[p.objectType] ?? 0) + 1;
    for (const v of p.views) {
      viewCounts[v.viewType] = (viewCounts[v.viewType] ?? 0) + 1;
    }
  }

  console.log("  Region types:", JSON.stringify(typeCounts));
  console.log("  View types:", JSON.stringify(viewCounts));

  // Show table objects and their continuation pattern
  const tableObjects = projected.filter((p) => p.objectType === "table");
  if (tableObjects.length > 0) {
    const continued = tableObjects.filter((p) => p.caption?.includes("(continued)"));
    console.log(`  Table objects: ${tableObjects.length} (${continued.length} continuations)`);
    for (const t of tableObjects.slice(0, 3)) {
      const payload = JSON.parse(t.rawPayload) as { content: string };
      console.log(`    caption="${t.caption?.slice(0, 60)}" | ${payload.content.length} chars | views: ${t.views.map((v) => v.viewType).join(", ")}`);
    }
  }

  return { regions: regions.length, projected: projected.length, typeCounts, viewCounts };
}

// ── Main ──

async function main() {
  console.log("=== Fulltext Table Pipeline Test ===\n");

  // Test 1: Defuddle path
  const defuddleCase = TEST_CASES[0]!;
  console.log(`--- ${defuddleCase.name} ---`);
  console.log(`URL: ${defuddleCase.url}`);

  const httpResult = await extractHtmlViaHttp(defuddleCase.url!, 1000);
  if (!httpResult) {
    console.log("FAILED: null result\n");
  } else {
    console.log(`Title: ${httpResult.title.slice(0, 80)}`);
    console.log(`Sections: ${httpResult.sections.length}, Words: ${httpResult.wordCount}`);
    const { pipeLines, htmlTables } = analyzeMarkdown(httpResult.markdown);
    console.log(`Markdown: ${pipeLines} pipe-table lines, ${htmlTables} HTML <table> tags`);
    showSampleTable(httpResult.markdown);
    console.log("\n  → markdownToRegions + projectRegions:");
    analyzeRegions(httpResult.markdown, httpResult.title);
    console.log();
  }

  // Test API paths
  for (const tc of TEST_CASES.slice(1)) {
    if (!("apiKey" in tc) || !(tc as { apiKey?: string }).apiKey) {
      console.log(`--- ${tc.name} --- SKIPPED (no API key)\n`);
      continue;
    }
    const apiCase = tc as { name: string; doi: string; provider: string; apiKey: string; insttoken?: string; endpoint: string };
    console.log(`--- ${apiCase.name} ---`);
    console.log(`DOI: ${apiCase.doi}`);

    const providerConfig: Record<string, unknown> = {
      provider: apiCase.provider,
      apiKey: apiCase.apiKey,
      enabled: true,
      timeoutMs: 30000,
    };
    if (apiCase.insttoken) providerConfig.insttoken = apiCase.insttoken;

    const apiResult = await extractFromApi({
      doi: apiCase.doi,
      providerConfig: providerConfig as Parameters<typeof extractFromApi>[0]["providerConfig"],
      endpoint: apiCase.endpoint,
      timeoutMs: 30000,
    });

    if (!apiResult.success) {
      console.log(`FAILED: ${(apiResult as { error: string }).error}\n`);
    } else {
      const c = apiResult.content;
      console.log(`Title: ${c.title.slice(0, 80)}`);
      console.log(`Sections: ${c.sections.length}, Figures: ${c.figures.length}`);
      if (c.markdown) {
        const { pipeLines, htmlTables } = analyzeMarkdown(c.markdown);
        console.log(`Markdown: ${pipeLines} pipe-table lines, ${htmlTables} HTML <table> tags`);
        showSampleTable(c.markdown);
        console.log("\n  → markdownToRegions + projectRegions:");
        analyzeRegions(c.markdown, c.title);
      } else {
        console.log("WARNING: no markdown field");
      }
      console.log();
    }
  }

  console.log("=== Done ===");
}

main().catch(console.error);
