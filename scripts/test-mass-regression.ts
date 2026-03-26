/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Mass regression test: run extractWithLocalDocling on ALL PDFs in data/papers/.
 * Reports pass/fail for each, with summary statistics.
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import type { ContentRegion } from "@/Types/Retrieval";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const PAPERS_DIR = "data/papers";
const MIN_CHARS_PER_PAGE = 50; // Less than this per page = suspicious

interface TestResult {
  file: string;
  ok: boolean;
  time: number;
  pages: number;
  regions: number;
  chars: number;
  tables: number;
  images: number;
  emptyTextRatio: number;
  errors: string[];
}

async function testOnePdf(filePath: string): Promise<TestResult> {
  const errors: string[] = [];
  const t0 = performance.now();

  let regions: ContentRegion[] = [];
  try {
    regions = await extractWithLocalDocling(filePath, {
      enableTableRecognition: true,
      confidenceThreshold: 0.25,
    });
  } catch (err) {
    const msg = (err as Error).message.slice(0, 150);
    // "PDF appears to be scanned" is expected for scanned PDFs — not a failure
    if (msg.includes("scanned")) {
      return { file: filePath, ok: true, time: performance.now() - t0, pages: 0, regions: 0, chars: 0, tables: 0, images: 0, emptyTextRatio: 0, errors: ["SCANNED (expected)"] };
    }
    errors.push(msg);
    return { file: filePath, ok: false, time: performance.now() - t0, pages: 0, regions: 0, chars: 0, tables: 0, images: 0, emptyTextRatio: 0, errors };
  }

  const elapsed = performance.now() - t0;

  let textCount = 0;
  let emptyTextCount = 0;
  let tableCount = 0;
  let imageCount = 0;
  let totalChars = 0;
  const pagesSeen = new Set<number>();

  for (const r of regions) {
    pagesSeen.add(r.pageNum);
    totalChars += r.content.length;
    if (r.type === "text") {
      textCount++;
      if (r.content.trim().length === 0) emptyTextCount++;
    } else if (r.type === "table") {
      tableCount++;
    } else if (r.type === "image") {
      imageCount++;
    }
  }

  const pages = pagesSeen.size;
  const emptyTextRatio = textCount > 0 ? emptyTextCount / textCount : 0;

  // Quality checks
  if (regions.length === 0) errors.push("No regions");
  if (textCount === 0) errors.push("No text regions");
  if (pages > 0 && totalChars / pages < MIN_CHARS_PER_PAGE) errors.push(`Low chars/page: ${(totalChars / pages).toFixed(0)}`);
  if (emptyTextRatio > 0.5) errors.push(`High empty text ratio: ${(emptyTextRatio * 100).toFixed(0)}%`);

  return {
    file: filePath,
    ok: errors.length === 0,
    time: elapsed,
    pages,
    regions: regions.length,
    chars: totalChars,
    tables: tableCount,
    images: imageCount,
    emptyTextRatio,
    errors,
  };
}

async function main() {
  const wallStart = performance.now();
  const files = readdirSync(PAPERS_DIR).filter((f) => f.endsWith(".pdf")).map((f) => join(PAPERS_DIR, f));
  console.log(`═══ Mass Regression Test: ${files.length} PDFs ═══\n`);

  const results: TestResult[] = [];
  let passed = 0;
  let failed = 0;
  let scanned = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i]!;
    const shortName = file.split("/").pop()!.slice(0, 12);
    const prefix = `[${i + 1}/${files.length}] ${shortName}`;

    const result = await testOnePdf(file);
    results.push(result);
    // Kill orphan node processes that might linger
    // (not needed with mupdf but defensive)

    const wallElapsed = ((performance.now() - wallStart) / 1000).toFixed(0);
    if (result.errors.some((e) => e.includes("SCANNED"))) {
      scanned++;
      console.log(`${prefix} SCANNED (${(result.time / 1000).toFixed(1)}s) [wall: ${wallElapsed}s]`);
    } else if (result.ok) {
      passed++;
      console.log(`${prefix} OK ${result.pages}p ${result.regions}r ${result.chars}ch ${(result.time / 1000).toFixed(1)}s [wall: ${wallElapsed}s]`);
    } else {
      failed++;
      console.log(`${prefix} FAIL: ${result.errors.join("; ")} [wall: ${wallElapsed}s]`);
    }
  }

  const wallEnd = performance.now();
  const wallTotal = wallEnd - wallStart;

  // Summary
  console.log(`\n═══ Summary ═══\n`);
  console.log(`Total: ${files.length}  Passed: ${passed}  Failed: ${failed}  Scanned: ${scanned}`);
  console.log(`Pass rate: ${((passed / (files.length - scanned)) * 100).toFixed(1)}% (excluding scanned)`);
  console.log(`\nWall clock: ${(wallTotal / 1000).toFixed(1)}s (${(wallTotal / 60000).toFixed(1)} min)`);

  // Aggregated stats
  const okResults = results.filter((r) => r.ok && !r.errors.some((e) => e.includes("SCANNED")));
  if (okResults.length > 0) {
    const totalTime = okResults.reduce((s, r) => s + r.time, 0);
    const totalPages = okResults.reduce((s, r) => s + r.pages, 0);
    const totalChars = okResults.reduce((s, r) => s + r.chars, 0);
    const totalTables = okResults.reduce((s, r) => s + r.tables, 0);
    console.log(`\nPerformance (${okResults.length} successful):`);
    console.log(`  Sum of extract times: ${(totalTime / 1000).toFixed(0)}s  Pages: ${totalPages}  Avg: ${(totalTime / totalPages).toFixed(0)}ms/page`);
    console.log(`  Wall clock per page: ${(wallTotal / totalPages).toFixed(0)}ms/page (includes overhead)`);
    console.log(`  Total chars: ${totalChars}  Tables: ${totalTables}`);
    console.log(`  Avg chars/page: ${(totalChars / totalPages).toFixed(0)}`);
  }

  // List failures
  const failures = results.filter((r) => !r.ok);
  if (failures.length > 0) {
    console.log(`\nFailures:`);
    for (const f of failures) {
      console.log(`  ${f.file.split("/").pop()!.slice(0, 16)}  ${f.errors.join("; ")}`);
    }
  }

  // Speed distribution
  const times = okResults.map((r) => r.time / r.pages).filter((t) => t > 0);
  if (times.length > 0) {
    times.sort((a, b) => a - b);
    console.log(`\nSpeed distribution (ms/page):`);
    console.log(`  p10: ${times[Math.floor(times.length * 0.1)]!.toFixed(0)}  p50: ${times[Math.floor(times.length * 0.5)]!.toFixed(0)}  p90: ${times[Math.floor(times.length * 0.9)]!.toFixed(0)}  max: ${times[times.length - 1]!.toFixed(0)}`);
  }

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
