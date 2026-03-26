/**
 * Real-world PDF extraction: 68 papers from realworld/pdf/
 * Direct call to extractWithLocalDocling, no DB involved.
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { shutdownRenderPool } from "@/Lib/PdfRenderPool";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const PDF_DIR = "realworld/pdf";

async function main() {
  const files = readdirSync(PDF_DIR).filter((f) => f.endsWith(".pdf")).map((f) => join(PDF_DIR, f));
  console.log(`═══ Real-world OCR: ${files.length} PDFs ═══\n`);

  const wallStart = performance.now();
  let passed = 0;
  let failed = 0;
  let totalPages = 0;
  let totalChars = 0;
  let totalTables = 0;
  let totalImages = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i]!;
    const shortName = file.split(/[/\\]/).pop()!.slice(0, 40);
    const wallElapsed = ((performance.now() - wallStart) / 1000).toFixed(0);

    const t0 = performance.now();
    try {
      const regions = await extractWithLocalDocling(file, { enableTableRecognition: true });
      const elapsed = performance.now() - t0;

      let chars = 0, tables = 0, images = 0;
      const pages = new Set<number>();
      for (const r of regions) {
        pages.add(r.pageNum);
        chars += r.content.length;
        if (r.type === "table") tables++;
        if (r.type === "image") images++;
      }

      totalPages += pages.size;
      totalChars += chars;
      totalTables += tables;
      totalImages += images;
      passed++;

      console.log(`[${i + 1}/${files.length}] ${shortName} OK ${pages.size}p ${regions.length}r ${(elapsed / 1000).toFixed(1)}s [wall: ${wallElapsed}s]`);
    } catch (err) {
      failed++;
      const elapsed = performance.now() - t0;
      console.log(`[${i + 1}/${files.length}] ${shortName} FAIL (${(elapsed / 1000).toFixed(1)}s): ${(err as Error).message.slice(0, 60)}`);
    }
  }

  const wallTotal = performance.now() - wallStart;
  console.log(`\n═══ Summary ═══`);
  console.log(`Total: ${files.length}  Passed: ${passed}  Failed: ${failed}`);
  console.log(`Wall clock: ${(wallTotal / 1000).toFixed(1)}s (${(wallTotal / 60000).toFixed(1)} min)`);
  console.log(`Pages: ${totalPages}  Tables: ${totalTables}  Images: ${totalImages}  Chars: ${totalChars}`);
  if (totalPages > 0) console.log(`Per page: ${(wallTotal / totalPages).toFixed(0)}ms`);

  await shutdownRenderPool();
}

main().catch(console.error);
