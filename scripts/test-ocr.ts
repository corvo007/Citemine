import "dotenv/config";
/**
 * Test script: call PaddleOCR cloud API with a real PDF and dump the result.
 * Usage: npx tsx scripts/test-ocr.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const JOB_URL = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs";
const TOKEN = process.env["OCR_TOKEN"];
if (TOKEN === undefined || TOKEN === "") {
  console.error("OCR_TOKEN environment variable is required");
  process.exit(1);
}
const MODEL = "PaddleOCR-VL-1.5";
const PDF_PATH = "OHR-Bench/pdfs/academic/2305.02437v3.pdf";

const headers: Record<string, string> = {
  Authorization: `bearer ${TOKEN}`,
};

// 1. Submit job
console.log(`[TEST] Submitting ${PDF_PATH}...`);
const formData = new FormData();
formData.append("model", MODEL);
formData.append("optionalPayload", JSON.stringify({
  useDocOrientationClassify: false,
  useDocUnwarping: false,
  useChartRecognition: false,
}));
formData.append("file", new Blob([readFileSync(PDF_PATH)], { type: "application/pdf" }), PDF_PATH);

const submitResp = await fetch(JOB_URL, { method: "POST", headers, body: formData });
if (!submitResp.ok) {
  console.error("Submit failed:", submitResp.status, await submitResp.text());
  process.exit(1);
}
const submitData = await submitResp.json() as { data: { jobId: string } };
const jobId = submitData.data.jobId;
console.log(`[TEST] Job ID: ${jobId}`);

// 2. Poll
let jsonlUrl = "";
for (let i = 0; i < 60; i++) {
  const pollResp = await fetch(`${JOB_URL}/${jobId}`, { headers });
  const pollData = await pollResp.json() as {
    data: {
      state: string;
      errorMsg?: string;
      extractProgress?: { totalPages: number; extractedPages: number };
      resultUrl?: { jsonUrl: string };
    };
  };

  const { state } = pollData.data;
  if (state === "done") {
    jsonlUrl = pollData.data.resultUrl?.jsonUrl ?? "";
    console.log(`[TEST] Done!`);
    break;
  }
  if (state === "failed") {
    console.error("Job failed:", pollData.data.errorMsg);
    process.exit(1);
  }
  const progress = pollData.data.extractProgress;
  if (progress !== undefined) {
    console.log(`[TEST] ${state}: ${progress.extractedPages}/${progress.totalPages} pages`);
  } else {
    console.log(`[TEST] ${state}...`);
  }
  await new Promise((r) => setTimeout(r, 5000));
}

if (jsonlUrl === "") {
  console.error("Timeout or no result URL");
  process.exit(1);
}

// 3. Fetch result
console.log(`[TEST] Fetching JSONL from: ${jsonlUrl}`);
const resultResp = await fetch(jsonlUrl);
const resultText = await resultResp.text();

// Save full JSONL for inspection
mkdirSync("tmp", { recursive: true });
writeFileSync("tmp/ocr-result.jsonl", resultText);
console.log(`[TEST] Full JSONL saved to tmp/ocr-result.jsonl`);

// 4. Parse and dump structure of first page
const lines = resultText.trim().split("\n");
for (const [idx, line] of lines.entries()) {
  const parsed = JSON.parse(line);
  const layouts = parsed.result.layoutParsingResults;
  console.log(`\n[TEST] JSONL line ${idx}: ${layouts.length} pages`);

  for (const [pageIdx, layout] of layouts.entries()) {
    console.log(`\n--- Page ${pageIdx} ---`);

    // prunedResult structure
    const pruned = layout.prunedResult;
    console.log("prunedResult keys:", Object.keys(pruned));
    // Dump prunedResult (first 2 pages only, truncated)
    if (pageIdx < 2) {
      const prunedStr = JSON.stringify(pruned, null, 2);
      console.log("prunedResult (first 3000 chars):", prunedStr.slice(0, 3000));
    }

    // markdown summary
    const md = layout.markdown;
    console.log("markdown.text length:", md.text.length);
    console.log("markdown.images count:", Object.keys(md.images).length);
    if (pageIdx < 2) {
      console.log("markdown.text (first 500 chars):", md.text.slice(0, 500));
    }
  }
}
