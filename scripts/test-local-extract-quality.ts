/**
 * Test LocalExtractor (hybrid: MuPDF text + layout model) on benchmark PDFs.
 *
 * Usage: npx tsx scripts/test-local-extract-quality.ts [count]
 *   count = number of random PDFs to test (default: 10, max: 50)
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const NAMED_PDFS: Record<string, string> = {
  chinese_bio: "29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf",
  physics_math: "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf",
  medical_img: "866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf",
  protein_tbl: "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
  review_long: "ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf",
};

async function main() {
  const count = Math.min(parseInt(process.argv[2] ?? "10"), 500);
  const outDir = join(process.cwd(), "data", "baseline");
  mkdirSync(outDir, { recursive: true });

  // Collect PDFs: named ones first, then random ones
  const namedFiles = new Set(Object.values(NAMED_PDFS));
  const allPdfs = readdirSync(join(process.cwd(), "data", "papers"))
    .filter((f) => f.endsWith(".pdf") && !namedFiles.has(f));

  // Shuffle and pick random ones
  const shuffled = allPdfs.sort(() => Math.random() - 0.5);
  const randomPdfs = shuffled.slice(0, Math.max(0, count - Object.keys(NAMED_PDFS).length));

  const pdfs: Array<{ name: string; file: string }> = [
    ...Object.entries(NAMED_PDFS).map(([name, file]) => ({ name, file })),
    ...randomPdfs.map((file) => ({ name: file.slice(0, 12), file })),
  ];

  const results: Array<{
    name: string;
    pages: number;
    regions: number;
    textRegions: number;
    tables: number;
    images: number;
    avgChars: number;
    timeMs: number;
    error?: string;
  }> = [];

  for (const { name, file } of pdfs) {
    const pdfPath = join("data", "papers", file);
    console.log(`\n━━━ ${name} ━━━`);

    try {
      const start = performance.now();
      const regions = await extractWithLocalDocling(pdfPath);
      const elapsed = performance.now() - start;

      const textRegions = regions.filter((r) => r.type === "text");
      const tables = regions.filter((r) => r.type === "table");
      const images = regions.filter((r) => r.type === "image");
      const totalChars = textRegions.reduce((s, r) => s + r.content.length, 0);
      const avgChars = textRegions.length > 0 ? Math.round(totalChars / textRegions.length) : 0;

      // Count pages
      const pageNums = new Set(regions.map((r) => r.pageNum));
      const pages = pageNums.size;

      console.log(`  ${pages}p | ${regions.length} regions (${textRegions.length} text, ${tables.length} table, ${images.length} img) | avg ${avgChars} chars | ${(elapsed / 1000).toFixed(1)}s`);

      // Save markdown for named PDFs
      if (Object.keys(NAMED_PDFS).includes(name)) {
        const nameDir = join(outDir, name);
        mkdirSync(nameDir, { recursive: true });
        const lines = [`# ${name} — Hybrid Extractor\n`];
        lines.push(`Regions: ${regions.length} | Text: ${textRegions.length} | Tables: ${tables.length} | Images: ${images.length} | Avg: ${avgChars}\n`);
        let curPage = -1;
        for (const r of regions) {
          if (r.pageNum !== curPage) { curPage = r.pageNum; lines.push(`\n## Page ${curPage + 1}\n`); }
          lines.push(`### [${r.type}/${r.layoutLabel}] ${r.content.length} chars\n`);
          lines.push(r.content.slice(0, 300) + (r.content.length > 300 ? "..." : "") + "\n");
        }
        writeFileSync(join(nameDir, "hybrid-extract.md"), lines.join("\n"), "utf-8");
      }

      results.push({ name, pages, regions: regions.length, textRegions: textRegions.length, tables: tables.length, images: images.length, avgChars, timeMs: Math.round(elapsed) });
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 80) : String(err);
      console.log(`  ⚠ ERROR: ${msg}`);
      results.push({ name, pages: 0, regions: 0, textRegions: 0, tables: 0, images: 0, avgChars: 0, timeMs: 0, error: msg });
    }
  }

  // Summary table
  console.log("\n\n━━━ Summary ━━━\n");
  console.log("Name           │ Pages │ Regions │ Text │ Tbl │ Img │ Avg Chars │   Time");
  console.log("───────────────┼───────┼─────────┼──────┼─────┼─────┼───────────┼───────");
  for (const r of results) {
    if (r.error) {
      console.log(`${r.name.padEnd(15)}│ ERROR: ${r.error.slice(0, 60)}`);
    } else {
      console.log(
        `${r.name.padEnd(15)}│ ${String(r.pages).padStart(5)} │ ${String(r.regions).padStart(7)} │ ${String(r.textRegions).padStart(4)} │ ${String(r.tables).padStart(3)} │ ${String(r.images).padStart(3)} │ ${String(r.avgChars).padStart(9)} │ ${(r.timeMs / 1000).toFixed(1).padStart(5)}s`,
      );
    }
  }

  // Aggregate stats
  const successful = results.filter((r) => !r.error);
  const errors = results.filter((r) => r.error);
  const totalPages = successful.reduce((s, r) => s + r.pages, 0);
  const avgAvgChars = successful.length > 0 ? Math.round(successful.reduce((s, r) => s + r.avgChars, 0) / successful.length) : 0;
  const avgTime = successful.length > 0 ? (successful.reduce((s, r) => s + r.timeMs, 0) / successful.length / 1000).toFixed(1) : "0";
  console.log(`\n${successful.length}/${results.length} success | ${totalPages} pages | avg ${avgAvgChars} chars/region | avg ${avgTime}s/pdf`);
  if (errors.length > 0) console.log(`${errors.length} errors (likely scanned PDFs)`);

  writeFileSync(join(outDir, "hybrid-summary.json"), JSON.stringify(results, null, 2), "utf-8");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
