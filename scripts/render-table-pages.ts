/**
 * Render pages known to contain tables from our evaluation PDFs.
 */
import * as mupdf from "mupdf";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT_DIR = join(process.cwd(), "data", "bench-pages");
mkdirSync(OUT_DIR, { recursive: true });

// Papers with known tables and their table pages (0-indexed)
const TABLE_PAGES: Array<{ file: string; pages: number[]; tag: string }> = [
  // #01 Protein structure - Tables 1,2,3 on pages 3,5
  { file: "76418d6e82bcf837408ad050d1db649a8ab83e2d26dcffa253ba58a96393a3b7.pdf", pages: [3, 5], tag: "76418d6e82bc" },
  // #02 GLP-1 kidney - Baseline table on page 4
  { file: "68220a5aa20d1260a2e70171d89cac4a9c482aac8adef5b857993f4946cdd791.pdf", pages: [3, 4], tag: "68220a5aa20d" },
  // #06 Gut microbiome - Table 1 on page 2
  { file: "fd30c71ccd8d0bb579e54e59f498f26870a89275a37e8561c4e842cd2b877703.pdf", pages: [2, 3], tag: "fd30c71ccd8d" },
];

const ZOOM = 2;

for (const { file, pages, tag } of TABLE_PAGES) {
  const pdfPath = join(process.cwd(), "data", "papers", file);
  console.log(`Rendering ${tag}...`);
  try {
    const doc = mupdf.Document.openDocument(pdfPath, "application/pdf") as mupdf.PDFDocument;
    for (const p of pages) {
      if (p >= doc.countPages()) continue;
      const page = doc.loadPage(p);
      const pixmap = page.toPixmap(mupdf.Matrix.scale(ZOOM, ZOOM), mupdf.ColorSpace.DeviceRGB, false, true);
      const outFile = join(OUT_DIR, `${tag}_p${p}.png`);
      writeFileSync(outFile, pixmap.asPNG());
      console.log(`  p${p}`);
    }
  } catch (err) {
    console.log(`  ERROR: ${(err as Error).message.slice(0, 80)}`);
  }
}
console.log("Done");
