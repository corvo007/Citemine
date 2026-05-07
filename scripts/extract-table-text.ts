/**
 * Extract MuPDF text lines with positions from table pages using the project's
 * existing PdfTextExtractor. Saves JSON for Rust benchmark.
 */
import { extractStructuredPage, clearDocCache } from "@/Providers/OCR/PdfTextExtractor";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT_DIR = join(process.cwd(), "data", "bench-pages");
const ZOOM = 2;

interface TextLine { text: string; x1: number; y1: number; x2: number; y2: number }

const PAGES = [
  { file: "data/papers/68220a5aa20d1260a2e70171d89cac4a9c482aac8adef5b857993f4946cdd791.pdf", pages: [1, 3, 4], tag: "68220a5aa20d" },
  { file: "data/papers/76418d6e82bcf837408ad050d1db649a8ab83e2d26dcffa253ba58a96393a3b7.pdf", pages: [2, 3, 5], tag: "76418d6e82bc" },
  { file: "data/papers/fd30c71ccd8d0bb579e54e59f498f26870a89275a37e8561c4e842cd2b877703.pdf", pages: [1, 2], tag: "fd30c71ccd8d" },
];

for (const { file, pages, tag } of PAGES) {
  clearDocCache();
  for (const p of pages) {
    const page = extractStructuredPage(file, p);
    const lines: TextLine[] = [];
    for (const block of page.blocks) {
      for (const line of block.lines) {
        if (line.text.trim().length === 0) continue;
        // Convert PDF coords to image pixel coords (2x zoom)
        lines.push({
          text: line.text,
          x1: line.bbox.x1 * ZOOM,
          y1: line.bbox.y1 * ZOOM,
          x2: line.bbox.x2 * ZOOM,
          y2: line.bbox.y2 * ZOOM,
        });
      }
    }
    const outFile = join(OUT_DIR, `${tag}_p${p}_text.json`);
    writeFileSync(outFile, JSON.stringify(lines, null, 2));
    console.log(`${tag}_p${p}: ${lines.length} text lines`);
  }
}
console.log("Done");
