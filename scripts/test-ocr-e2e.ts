/**
 * E2E test: PDF → local ONNX extraction → embedding → query.
 * Uses existing PDFs from data/papers/ to bypass download.
 * Measures: OCR time + embedding time + query time.
 */

import "dotenv/config";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { parsePdf } from "@/Services/Ingestion/OCR";
import { join } from "node:path";

const TEST_PDFS = [
  "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf",
  "data/papers/4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf",
  "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
];

async function main() {
  initializeDatabase();
  registerAllProviders();

  console.log("═══ OCR E2E: local ONNX extraction ═══\n");

  const wallStart = performance.now();

  for (const pdf of TEST_PDFS) {
    const absPath = join(process.cwd(), pdf);
    const shortName = pdf.split("/").pop()!.slice(0, 12);

    console.log(`--- ${shortName} ---`);
    const t0 = performance.now();
    try {
      const regions = await parsePdf(absPath, (msg) => console.log(`  [degradation] ${msg}`));
      const elapsed = performance.now() - t0;

      let chars = 0, text = 0, table = 0, image = 0;
      const pages = new Set<number>();
      for (const r of regions) {
        pages.add(r.pageNum);
        chars += r.content.length;
        if (r.type === "text") text++;
        else if (r.type === "table") table++;
        else if (r.type === "image") image++;
      }

      console.log(`  ${(elapsed / 1000).toFixed(1)}s | ${pages.size}p | ${regions.length}r | ${chars}ch | ${text}T ${table}tbl ${image}img`);
    } catch (err) {
      const elapsed = performance.now() - t0;
      console.log(`  FAILED (${(elapsed / 1000).toFixed(1)}s): ${(err as Error).message.slice(0, 100)}`);
    }
  }

  const wallTotal = performance.now() - wallStart;
  console.log(`\nTotal: ${(wallTotal / 1000).toFixed(1)}s for ${TEST_PDFS.length} papers`);
}

main().catch(console.error);
