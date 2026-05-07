/**
 * Render specific pages from our evaluation PDFs as PNG for Rust model benchmarking.
 * Saves to data/bench-pages/
 */
import * as mupdf from "mupdf";
import { mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const OUT_DIR = join(process.cwd(), "data", "bench-pages");
mkdirSync(OUT_DIR, { recursive: true });

// Use the same 10 PDFs from our extraction evaluation
const EVAL_PDFS = [
  "76418d6e82bcf837408ad050d1db649a8ab83e2d26dcffa253ba58a96393a3b7.pdf", // #01 protein structure (EN, Wiley)
  "68220a5aa20d1260a2e70171d89cac4a9c482aac8adef5b857993f4946cdd791.pdf", // #02 GLP-1 kidney (EN, Circulation)
  "bf30c3a0c2d1ce75f2d10b7a231b22f5ad599f0ed8b132bea703cfcf75346139.pdf", // #03 hydrogel patch (ZH, Wiley)
  "fd30c71ccd8d0bb579e54e59f498f26870a89275a37e8561c4e842cd2b877703.pdf", // #06 gut microbiome (EN, JCI)
  "6ba9349de81e323861170f7dac9f468c2f436f405793d8d96006c2bc00828523.pdf", // #08 microcapsules (ZH, 农药学学报)
];

// Render pages 0-2 from each PDF (first 3 pages cover title/abstract/body)
const PAGES_PER_PDF = 3;
const ZOOM = 2; // 2x zoom for layout detection

async function main() {
  let total = 0;
  for (const file of EVAL_PDFS) {
    const pdfPath = join(process.cwd(), "data", "papers", file);
    const hash = file.slice(0, 12);
    console.log(`Rendering ${hash}...`);

    try {
      const doc = mupdf.Document.openDocument(pdfPath, "application/pdf") as mupdf.PDFDocument;
      const pageCount = doc.countPages();

      for (let p = 0; p < Math.min(PAGES_PER_PDF, pageCount); p++) {
        const page = doc.loadPage(p);
        const [, , w, h] = page.getBounds();
        const pixmap = page.toPixmap(
          mupdf.Matrix.scale(ZOOM, ZOOM),
          mupdf.ColorSpace.DeviceRGB,
          false,
          true,
        );
        const png = pixmap.asPNG();
        const outFile = join(OUT_DIR, `${hash}_p${p}.png`);
        writeFileSync(outFile, png);
        console.log(`  p${p}: ${Math.round(w * ZOOM)}x${Math.round(h * ZOOM)}`);
        total++;
      }
    } catch (err) {
      console.log(`  ERROR: ${(err as Error).message.slice(0, 80)}`);
    }
  }
  console.log(`\nRendered ${total} pages to ${OUT_DIR}`);
}

main().catch(console.error);
