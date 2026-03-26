import "dotenv/config";
/**
 * Test script: PaddleOCR sync API (infer + restructure).
 * Usage: OCR_TOKEN=xxx npx tsx scripts/test-sync-ocr.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const TOKEN = process.env["OCR_TOKEN"];
if (TOKEN === undefined || TOKEN === "") {
  console.error("OCR_TOKEN environment variable is required");
  process.exit(1);
}

const SERVICE_URL = "https://qftbxcz821fa60n3.aistudio-app.com";
const PDF_PATH = "OHR-Bench/pdfs/academic/2305.02437v3.pdf";

const headers: Record<string, string> = {
  Authorization: `token ${TOKEN}`,
  "Content-Type": "application/json",
};

// 1. Infer: send base64 PDF
console.log(`[TEST] Reading ${PDF_PATH}...`);
const fileBytes = readFileSync(PDF_PATH);
const fileData = Buffer.from(fileBytes).toString("base64");
console.log(`[TEST] File size: ${(fileBytes.byteLength / 1024).toFixed(0)} KB, base64: ${(fileData.length / 1024).toFixed(0)} KB`);

console.log(`[TEST] Calling POST ${SERVICE_URL}/layout-parsing...`);
const inferResp = await fetch(`${SERVICE_URL}/layout-parsing`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    file: fileData,
    fileType: 0,
    useDocOrientationClassify: false,
    useDocUnwarping: false,
    useChartRecognition: false,
  }),
});

console.log(`[TEST] Infer status: ${inferResp.status}`);
if (!inferResp.ok) {
  console.error("Infer failed:", await inferResp.text());
  process.exit(1);
}

interface InferResult {
  logId: string;
  errorCode: number;
  errorMsg: string;
  result: {
    layoutParsingResults: Array<{
      prunedResult: Record<string, unknown>;
      markdown: { text: string; images: Record<string, string> };
    }>;
  };
}

const inferData = (await inferResp.json()) as InferResult;
console.log(`[TEST] errorCode=${inferData.errorCode}, msg=${inferData.errorMsg}`);

const layouts = inferData.result.layoutParsingResults;
console.log(`[TEST] Got ${layouts.length} pages from infer`);

// Show first page
if (layouts.length > 0) {
  const first = layouts[0]!;
  const blocks = (first.prunedResult["parsing_res_list"] ?? []) as Array<{ block_label: string; block_order: number | null }>;
  console.log(`[TEST] Page 0: ${blocks.length} blocks`);
  for (const b of blocks.slice(0, 5)) {
    console.log(`  [${b.block_label}] order=${b.block_order}`);
  }
}

// 2. Restructure
const pages = layouts.map((l) => ({
  prunedResult: l.prunedResult,
  markdownImages: l.markdown.images,
}));

console.log(`\n[TEST] Calling POST ${SERVICE_URL}/restructure-pages...`);
const restructResp = await fetch(`${SERVICE_URL}/restructure-pages`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    pages,
    mergeTables: true,
    relevelTitles: true,
    concatenatePages: false,
  }),
});

console.log(`[TEST] Restructure status: ${restructResp.status}`);
if (!restructResp.ok) {
  console.error("Restructure failed:", await restructResp.text());
  process.exit(1);
}

interface RestructureResult {
  errorCode: number;
  errorMsg: string;
  result: {
    layoutParsingResults: Array<{
      prunedResult: {
        parsing_res_list: Array<{ block_label: string; block_order: number | null; block_content: string }>;
      };
    }>;
  };
}

const restructData = (await restructResp.json()) as RestructureResult;
console.log(`[TEST] errorCode=${restructData.errorCode}, msg=${restructData.errorMsg}`);

const rLayouts = restructData.result.layoutParsingResults;
console.log(`[TEST] Got ${rLayouts.length} restructured pages`);

// Compare block_order before/after
if (rLayouts.length > 0) {
  const rBlocks = rLayouts[0]!.prunedResult.parsing_res_list;
  console.log(`\n[TEST] Page 0 after restructure: ${rBlocks.length} blocks`);
  for (const b of rBlocks.slice(0, 8)) {
    const content = b.block_content.slice(0, 60).replace(/\n/g, "\\n");
    console.log(`  [${b.block_label}] order=${b.block_order} "${content}"`);
  }
}

// Save full results for inspection
mkdirSync("tmp", { recursive: true });
writeFileSync("tmp/sync-infer-result.json", JSON.stringify(inferData, null, 2));
writeFileSync("tmp/sync-restructure-result.json", JSON.stringify(restructData, null, 2));
console.log("\n[TEST] Results saved to tmp/sync-*.json");
