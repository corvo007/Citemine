/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Compare 3 extraction modes on the same 5 papers:
 * 1. Local GPU (DirectML) — default
 * 2. Local CPU
 * 3. Online OCR API (from existing DB data)
 *
 * Reports: speed, region count, char count, sample content quality.
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { disposeModels } from "@/Lib/OnnxSessionManager";
import { shutdownRenderPool } from "@/Lib/PdfRenderPool";
import type { ContentRegion } from "@/Types/Retrieval";
import * as ort from "onnxruntime-node";
import sqlite3 from "better-sqlite3";
import { join } from "node:path";

const TEST_PDFS = [
  { file: "data/papers/4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", hash: "4884833e", label: "physics_math", pages: 13 },
  { file: "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf", hash: "29a11805", label: "chinese_bio", pages: 7 },
  { file: "data/papers/866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf", hash: "866fb1c4", label: "medical_img", pages: 11 },
  { file: "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", hash: "17f6e499", label: "protein_tbl", pages: 16 },
  { file: "data/papers/ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf", hash: "ff273362", label: "review_long", pages: 26 },
];

function summarize(regions: ContentRegion[]) {
  let text = 0, table = 0, image = 0, chars = 0, empty = 0;
  for (const r of regions) {
    chars += r.content.length;
    if (r.type === "text") { text++; if (r.content.trim().length === 0) empty++; }
    else if (r.type === "table") table++;
    else if (r.type === "image") image++;
  }
  return { text, table, image, chars, empty };
}

async function runLocalMode(epList: string[], modeName: string) {
  console.log(`\n═══ ${modeName} ═══`);

  // Hack: override EP by modifying the session options temporarily
  // We need to dispose and recreate sessions with different EPs
  disposeModels();

  // Monkey-patch ort.InferenceSession.create to inject our EP
  const origCreate = ort.InferenceSession.create.bind(ort.InferenceSession);
  (ort.InferenceSession as unknown as { create: typeof origCreate }).create = async (path: any, options?: any) => {
    return origCreate(path, { ...options, executionProviders: epList });
  };

  const results: Array<{ label: string; time: number; regions: number; chars: number; text: number; table: number; empty: number }> = [];

  for (const pdf of TEST_PDFS) {
    const t0 = performance.now();
    const regions = await extractWithLocalDocling(pdf.file, { enableTableRecognition: false });
    const elapsed = performance.now() - t0;
    const s = summarize(regions);
    results.push({ label: pdf.label, time: elapsed, regions: regions.length, chars: s.chars, text: s.text, table: s.table, empty: s.empty });
    console.log(`  ${pdf.label.padEnd(15)} ${(elapsed / 1000).toFixed(1).padStart(6)}s  ${String(regions.length).padStart(4)}r  ${String(s.chars).padStart(7)}ch  ${String(s.text).padStart(4)}T  empty=${s.empty}`);
  }

  // Restore
  (ort.InferenceSession as unknown as { create: typeof origCreate }).create = origCreate;
  disposeModels();

  const totalTime = results.reduce((s, r) => s + r.time, 0);
  const totalPages = TEST_PDFS.reduce((s, p) => s + p.pages, 0);
  console.log(`  TOTAL: ${(totalTime / 1000).toFixed(1)}s for ${totalPages} pages = ${(totalTime / totalPages).toFixed(0)}ms/page`);

  return results;
}

function getOnlineOcrData() {
  console.log("\n═══ Online OCR (from DB) ═══");
  const dbPath = join(process.cwd(), "data", "app.db");
  const db = sqlite3(dbPath, { readonly: true });

  const results: Array<{ label: string; regions: number; chars: number; text: number; table: number }> = [];

  for (const pdf of TEST_PDFS) {
    const rows = db.prepare(`
      SELECT e.object_type, e.raw_payload
      FROM evidence_objects e JOIN works w ON e.work_id = w.id
      WHERE w.content_hash LIKE ?
    `).all(`${pdf.hash}%`) as Array<{ object_type: string; raw_payload: string }>;

    let text = 0, table = 0, chars = 0;
    for (const r of rows) {
      const payload = JSON.parse(r.raw_payload || "{}") as { content?: string };
      const content = payload.content ?? "";
      chars += content.length;
      if (r.object_type === "text") text++;
      else if (r.object_type === "table") table++;
    }

    results.push({ label: pdf.label, regions: rows.length, chars, text, table });
    console.log(`  ${pdf.label.padEnd(15)}         ${String(rows.length).padStart(4)}r  ${String(chars).padStart(7)}ch  ${String(text).padStart(4)}T  ${String(table).padStart(2)}tbl`);
  }

  db.close();

  // Online OCR speed estimate: ~60s per paper average (from E2E test data)
  const totalPages = TEST_PDFS.reduce((s, p) => s + p.pages, 0);
  console.log(`  TOTAL: ~${totalPages * 60 / 20}s estimated (${totalPages} pages × ~3s/page with 20x concurrency)`);

  return results;
}

async function main() {
  console.log("═══ Mode Comparison: GPU vs CPU vs Online OCR ═══\n");
  console.log(`Papers: ${TEST_PDFS.length}, Total pages: ${TEST_PDFS.reduce((s, p) => s + p.pages, 0)}`);

  // Mode 1: GPU (default)
  const gpuResults = await runLocalMode(["dml", "cuda", "coreml", "cpu"], "Local GPU (DirectML)");

  // Mode 2: CPU only
  const cpuResults = await runLocalMode(["cpu"], "Local CPU");

  // Mode 3: Online OCR (from database)
  const ocrResults = getOnlineOcrData();

  // Comparison table
  console.log("\n═══ Comparison ═══\n");
  console.log(`${"Paper".padEnd(15)} | ${"GPU time".padStart(8)} | ${"CPU time".padStart(8)} | ${"GPU ch".padStart(8)} | ${"CPU ch".padStart(8)} | ${"OCR ch".padStart(8)} | ${"OCR regions".padStart(10)}`);
  console.log("─".repeat(80));

  for (let i = 0; i < TEST_PDFS.length; i++) {
    const gpu = gpuResults[i]!;
    const cpu = cpuResults[i]!;
    const ocr = ocrResults[i];
    console.log(
      `${gpu.label.padEnd(15)} | ${(gpu.time / 1000).toFixed(1).padStart(7)}s | ${(cpu.time / 1000).toFixed(1).padStart(7)}s | ${String(gpu.chars).padStart(8)} | ${String(cpu.chars).padStart(8)} | ${String(ocr?.chars ?? "N/A").padStart(8)} | ${String(ocr?.regions ?? "N/A").padStart(10)}`,
    );
  }

  const gpuTotal = gpuResults.reduce((s, r) => s + r.time, 0);
  const cpuTotal = cpuResults.reduce((s, r) => s + r.time, 0);
  const totalPages = TEST_PDFS.reduce((s, p) => s + p.pages, 0);
  console.log("─".repeat(80));
  console.log(`${"TOTAL".padEnd(15)} | ${(gpuTotal / 1000).toFixed(1).padStart(7)}s | ${(cpuTotal / 1000).toFixed(1).padStart(7)}s |`);
  console.log(`${"per page".padEnd(15)} | ${(gpuTotal / totalPages).toFixed(0).padStart(6)}ms | ${(cpuTotal / totalPages).toFixed(0).padStart(6)}ms | Online: ~3000ms (with 20x concurrency)`);
  console.log(`${"speedup vs OCR".padEnd(15)} | ${(3000 / (gpuTotal / totalPages)).toFixed(0).padStart(5)}x  | ${(3000 / (cpuTotal / totalPages)).toFixed(0).padStart(5)}x  |`);

  await shutdownRenderPool();
}

main().catch(console.error);
