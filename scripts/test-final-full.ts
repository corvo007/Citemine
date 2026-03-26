/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Final full test:
 * 1. Run all 124 PDFs with wall clock
 * 2. Randomly select 10, save detailed extraction to JSON for inspection
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { shutdownRenderPool } from "@/Lib/PdfRenderPool";
import type { ContentRegion } from "@/Types/Retrieval";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PAPERS_DIR = "data/papers";
const SAMPLE_COUNT = 10;

async function main() {
  const wallStart = performance.now();
  const files = readdirSync(PAPERS_DIR).filter((f) => f.endsWith(".pdf")).map((f) => join(PAPERS_DIR, f));
  console.log(`═══ Final Full Test: ${files.length} PDFs ═══\n`);

  // Pick 10 random papers for deep inspection
  const shuffled = [...files].sort(() => Math.random() - 0.5);
  const sampleFiles = new Set(shuffled.slice(0, SAMPLE_COUNT));

  const allResults: Array<{ file: string; ok: boolean; time: number; pages: number; regions: number; chars: number; tables: number; images: number }> = [];
  const sampleData: Array<{ file: string; regions: ContentRegion[] }> = [];
  let passed = 0;
  let failed = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i]!;
    const shortName = file.split(/[/\\]/).pop()!.slice(0, 12);
    const wallElapsed = ((performance.now() - wallStart) / 1000).toFixed(0);

    const t0 = performance.now();
    try {
      const regions = await extractWithLocalDocling(file, { enableTableRecognition: true });
      const elapsed = performance.now() - t0;

      let chars = 0, tables = 0, images = 0, pages = 0;
      const pagesSeen = new Set<number>();
      for (const r of regions) {
        pagesSeen.add(r.pageNum);
        chars += r.content.length;
        if (r.type === "table") tables++;
        if (r.type === "image") images++;
      }
      pages = pagesSeen.size;

      passed++;
      allResults.push({ file: shortName, ok: true, time: elapsed, pages, regions: regions.length, chars, tables, images });
      console.log(`[${i + 1}/${files.length}] ${shortName} OK ${pages}p ${regions.length}r ${chars}ch ${tables}tbl ${(elapsed / 1000).toFixed(1)}s [wall: ${wallElapsed}s]`);

      if (sampleFiles.has(file)) {
        sampleData.push({ file, regions });
      }
    } catch (err) {
      const elapsed = performance.now() - t0;
      const msg = (err as Error).message?.slice(0, 80) ?? "unknown";
      failed++;
      allResults.push({ file: shortName, ok: false, time: elapsed, pages: 0, regions: 0, chars: 0, tables: 0, images: 0 });
      console.log(`[${i + 1}/${files.length}] ${shortName} FAIL: ${msg} [wall: ${wallElapsed}s]`);
    }
  }

  const wallTotal = performance.now() - wallStart;
  const totalPages = allResults.reduce((s, r) => s + r.pages, 0);
  const totalTables = allResults.reduce((s, r) => s + r.tables, 0);
  const totalImages = allResults.reduce((s, r) => s + r.images, 0);
  const totalChars = allResults.reduce((s, r) => s + r.chars, 0);

  console.log(`\n═══ Summary ═══`);
  console.log(`Total: ${files.length}  Passed: ${passed}  Failed: ${failed}`);
  console.log(`Wall clock: ${(wallTotal / 1000).toFixed(1)}s (${(wallTotal / 60000).toFixed(1)} min)`);
  console.log(`Pages: ${totalPages}  Tables: ${totalTables}  Images: ${totalImages}  Chars: ${totalChars}`);
  console.log(`Per page: ${(wallTotal / totalPages).toFixed(0)}ms (wall clock)`);

  // Save sample data for deep inspection
  const sampleOutput = sampleData.map((s) => {
    const shortFile = s.file.split(/[/\\]/).pop()!;
    const tables = s.regions.filter((r) => r.type === "table");
    const images = s.regions.filter((r) => r.type === "image");
    const texts = s.regions.filter((r) => r.type === "text");
    return {
      file: shortFile,
      totalRegions: s.regions.length,
      textCount: texts.length,
      tableCount: tables.length,
      imageCount: images.length,
      totalChars: s.regions.reduce((sum, r) => sum + r.content.length, 0),
      page0: texts.filter((r) => r.pageNum === 0).slice(0, 5).map((r) => ({ caption: r.caption, content: r.content.slice(0, 150) })),
      tables: tables.map((t) => ({ page: t.pageNum, content: t.content.slice(0, 500) })),
      images: images.slice(0, 5).map((img) => ({ page: img.pageNum, caption: img.caption, path: img.imagePath })),
      middlePage: (() => {
        const maxPage = Math.max(...s.regions.map((r) => r.pageNum));
        const mid = Math.floor(maxPage / 2);
        return texts.filter((r) => r.pageNum === mid).slice(0, 3).map((r) => r.content.slice(0, 200));
      })(),
    };
  });

  writeFileSync("data/media/_sample_inspection.json", JSON.stringify(sampleOutput, null, 2));
  console.log(`\nSample inspection data saved to data/media/_sample_inspection.json (${sampleData.length} papers)`);

  await shutdownRenderPool();
}

main().catch(console.error);
