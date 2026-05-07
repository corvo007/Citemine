/**
 * Batch extraction test: process N random PDFs, measure performance, sample quality.
 * Usage: npx tsx scripts/batch-extraction-test.ts [--count 100] [--sample 10]
 */
import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { disposeNativeModels } from "@/Providers/OCR/NativeAddonManager";
import { readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const PDF_DIR = "data/papers";
const OUT_DIR = "data/eval-extraction";
mkdirSync(OUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const countIdx = args.indexOf("--count");
const sampleIdx = args.indexOf("--sample");
const count = countIdx >= 0 ? parseInt(args[countIdx + 1]!) : 100;
const sampleSize = sampleIdx >= 0 ? parseInt(args[sampleIdx + 1]!) : 10;

const allPdfs = readdirSync(PDF_DIR).filter((f) => f.endsWith(".pdf"));
console.log(`Total PDFs: ${allPdfs.length}, testing: ${count}, quality sample: ${sampleSize}\n`);

// Shuffle and pick
const shuffled = [...allPdfs].sort(() => Math.random() - 0.5);
const selected = shuffled.slice(0, count);

interface Result {
  file: string;
  pages: number;
  regions: number;
  text: number;
  table: number;
  image: number;
  chars: number;
  timeMs: number;
  error?: string;
}

const results: Result[] = [];
let totalTime = 0;
let failures = 0;

for (let i = 0; i < selected.length; i++) {
  const file = selected[i]!;
  const pdfPath = `${PDF_DIR}/${file}`;
  const t0 = performance.now();

  try {
    const regions = await extractWithLocalDocling(pdfPath, {
      confidenceThreshold: 0.3,
      enableTableRecognition: true,
      skipImages: true,
    });

    const elapsed = performance.now() - t0;
    totalTime += elapsed;

    const byType: Record<string, number> = {};
    let totalChars = 0;
    for (const r of regions) {
      byType[r.type] = (byType[r.type] ?? 0) + 1;
      totalChars += r.content.length;
    }

    const pageCount = Math.max(...regions.map((r) => r.pageNum), 0);

    results.push({
      file: file.slice(0, 16),
      pages: pageCount,
      regions: regions.length,
      text: byType["text"] ?? 0,
      table: byType["table"] ?? 0,
      image: byType["image"] ?? 0,
      chars: totalChars,
      timeMs: Math.round(elapsed),
    });

    const status = `[${i + 1}/${selected.length}] ${file.slice(0, 12)}... ${pageCount}p ${regions.length}r ${Math.round(elapsed)}ms`;
    process.stdout.write(`\r${status.padEnd(80)}`);
  } catch (err) {
    const elapsed = performance.now() - t0;
    totalTime += elapsed;
    failures++;
    results.push({
      file: file.slice(0, 16),
      pages: 0,
      regions: 0,
      text: 0,
      table: 0,
      image: 0,
      chars: 0,
      timeMs: Math.round(elapsed),
      error: (err as Error).message?.slice(0, 80),
    });
    process.stdout.write(`\r[${i + 1}/${selected.length}] ${file.slice(0, 12)}... FAILED: ${(err as Error).message?.slice(0, 40)}`.padEnd(80));
  }
}

console.log("\n");

// Stats
const successful = results.filter((r) => !r.error);
const times = successful.map((r) => r.timeMs).sort((a, b) => a - b);
const pages = successful.map((r) => r.pages);
const regions = successful.map((r) => r.regions);
const chars = successful.map((r) => r.chars);

const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
const p50 = (arr: number[]) => arr[Math.floor(arr.length / 2)]!;
const p95 = (arr: number[]) => arr[Math.floor(arr.length * 0.95)]!;

console.log("=== Performance Summary ===");
console.log(`  Processed: ${successful.length}/${count} (${failures} failures)`);
console.log(`  Total time: ${(totalTime / 1000).toFixed(1)}s`);
console.log(`  Time/doc:  avg=${avg(times).toFixed(0)}ms  p50=${p50(times)}ms  p95=${p95(times)}ms  max=${times[times.length - 1]}ms`);
console.log(`  Pages/doc: avg=${avg(pages).toFixed(1)}  p50=${p50(pages)}  max=${Math.max(...pages)}`);
console.log(`  Regions/doc: avg=${avg(regions).toFixed(1)}  p50=${p50(regions)}`);
console.log(`  Chars/doc: avg=${avg(chars).toFixed(0)}  p50=${p50(chars)}`);
console.log(`  Tables: ${successful.reduce((s, r) => s + r.table, 0)} total in ${successful.filter((r) => r.table > 0).length} docs`);
console.log(`  Throughput: ${(successful.length / (totalTime / 1000)).toFixed(1)} docs/sec`);

// Failure analysis
if (failures > 0) {
  console.log(`\n=== Failures (${failures}) ===`);
  for (const r of results.filter((r) => r.error)) {
    console.log(`  ${r.file}: ${r.error}`);
  }
}

// Quality sample — pick 10 random successful results, save full extraction
console.log(`\n=== Quality Sample (${sampleSize} docs) ===`);
const sampleDocs = [...successful].sort(() => Math.random() - 0.5).slice(0, sampleSize);

for (const doc of sampleDocs) {
  const file = allPdfs.find((f) => f.startsWith(doc.file))!;
  const pdfPath = `${PDF_DIR}/${file}`;

  const regions2 = await extractWithLocalDocling(pdfPath, {
    confidenceThreshold: 0.3,
    enableTableRecognition: true,
    skipImages: false,
  });

  const outPath = join(OUT_DIR, `${doc.file}.md`);
  let md = `# ${doc.file}\n\nPages: ${doc.pages} | Regions: ${regions2.length} | Time: ${doc.timeMs}ms\n\n`;

  for (const r of regions2) {
    md += `## [p${r.pageNum}] ${r.type} — ${r.layoutLabel}`;
    if (r.caption) md += ` | caption: ${r.caption.slice(0, 80)}`;
    if (r.imagePath) md += ` | image: ${r.imagePath.split("/").pop()}`;
    md += "\n\n";
    md += r.content + "\n\n";
    md += "---\n\n";
  }

  writeFileSync(outPath, md);
  console.log(`  ${doc.file}: ${doc.pages}p ${regions2.length}r → ${outPath}`);
}

// Save full results as JSON
writeFileSync(join(OUT_DIR, "batch-results.json"), JSON.stringify(results, null, 2));
console.log(`\nResults saved to ${OUT_DIR}/`);

disposeNativeModels();
