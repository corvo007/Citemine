import "dotenv/config";
/**
 * Test script: call PaddleOCR restructurePages API with cached JSONL.
 * Usage: npx tsx scripts/test-restructure.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const TOKEN = process.env["OCR_TOKEN"];
if (TOKEN === undefined || TOKEN === "") {
  console.error("OCR_TOKEN environment variable is required");
  process.exit(1);
}
const JSONL_PATH = "tmp/ocr-result.jsonl";
const SERVICE_ORIGIN = "https://paddleocr.aistudio-app.com";

interface OcrJsonlLine {
  result: {
    layoutParsingResults: Array<{
      prunedResult: Record<string, unknown>;
      markdown: { text: string; images: Record<string, string> };
    }>;
  };
}

interface RestructuredBlock {
  block_label: string;
  block_content: string;
  block_order: number | null;
}

interface RestructureResult {
  logId?: string;
  errorCode?: number;
  errorMsg?: string;
  result?: {
    layoutParsingResults: Array<{
      prunedResult: {
        parsing_res_list: RestructuredBlock[];
      };
      markdown: { text: string; images: Record<string, string> };
    }>;
  };
}

// 1. Read existing JSONL
console.log(`[TEST] Reading ${JSONL_PATH}...`);
const jsonlText = readFileSync(JSONL_PATH, "utf-8");
const lines = jsonlText.trim().split("\n").filter((l) => l.length > 0);

// 2. Extract pages
const pages: Array<{
  prunedResult: Record<string, unknown>;
  markdownImages: Record<string, string>;
}> = [];

for (const line of lines) {
  const parsed = JSON.parse(line) as OcrJsonlLine;
  for (const layout of parsed.result.layoutParsingResults) {
    pages.push({
      prunedResult: layout.prunedResult,
      markdownImages: layout.markdown.images,
    });
  }
}
console.log(`[TEST] Extracted ${pages.length} pages from JSONL`);

// 3. Try restructurePages at multiple possible URLs
const CANDIDATE_URLS = [
  `${SERVICE_ORIGIN}/restructure-pages`,
  `${SERVICE_ORIGIN}/api/v2/ocr/restructure-pages`,
];

const headers: Record<string, string> = {
  Authorization: `bearer ${TOKEN}`,
  "Content-Type": "application/json",
};

const requestBody = JSON.stringify({
  pages,
  mergeTables: true,
  relevelTitles: true,
  concatenatePages: false,
});

console.log(`[TEST] Request body size: ${(requestBody.length / 1024).toFixed(1)} KB`);

for (const url of CANDIDATE_URLS) {
  console.log(`\n[TEST] Trying POST ${url}...`);
  try {
    const resp = await fetch(url, { method: "POST", headers, body: requestBody });
    console.log(`[TEST] Response status: ${resp.status}`);

    if (resp.ok) {
      const data = (await resp.json()) as RestructureResult;
      mkdirSync("tmp", { recursive: true });
      writeFileSync("tmp/restructure-result.json", JSON.stringify(data, null, 2));
      console.log(`[TEST] Success! Saved to tmp/restructure-result.json`);

      const layouts = data.result?.layoutParsingResults;
      if (layouts !== undefined) {
        console.log(`[TEST] Got ${layouts.length} restructured pages`);

        // Show block_order changes on first 2 pages
        for (let p = 0; p < Math.min(2, layouts.length); p++) {
          const blocks = layouts[p]?.prunedResult.parsing_res_list;
          if (blocks === undefined) continue;
          console.log(`\n--- Page ${p}: ${blocks.length} blocks ---`);
          for (const b of blocks.slice(0, 8)) {
            const content = String(b.block_content).slice(0, 60).replace(/\n/g, "\\n");
            console.log(`  [${b.block_label}] order=${b.block_order} "${content}"`);
          }
        }
      } else {
        console.log(`[TEST] Unexpected shape:`, JSON.stringify(data).slice(0, 500));
      }
      process.exit(0);
    } else {
      const errText = await resp.text();
      console.log(`[TEST] Error: ${errText.slice(0, 500)}`);
    }
  } catch (err) {
    console.error(`[TEST] Fetch error:`, err);
  }
}

console.log("\n[TEST] All candidate URLs failed.");
process.exit(1);
