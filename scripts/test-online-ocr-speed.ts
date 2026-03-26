/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Actually call online OCR APIs and measure real speed.
 * Tests PaddleOCR on 3 papers (small ones to avoid long waits).
 */

import { parsePdf } from "@/Services/Ingestion/OCR";
import type { ContentRegion } from "@/Types/Retrieval";

// Only test small papers to keep total time manageable
const TEST_PDFS = [
  { file: "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf", label: "chinese_bio", pages: 7 },
  { file: "data/papers/4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", label: "physics_math", pages: 13 },
  { file: "data/papers/ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf", label: "review_long", pages: 26 },
];

async function main() {
  console.log("═══ Online OCR Real Speed Test ═══\n");
  console.log("Using parsePdf() which tries local_docling first, then falls back to remote OCR.");
  console.log("We need to disable local_docling to force remote OCR.\n");

  // We can't easily disable local_docling from here since it reads from DB settings.
  // Instead, call the OCR providers directly.
  const { getOcrProvider } = await import("@/Lib/ProviderRegistry");
  const { getSettings } = await import("@/Services/Settings");

  // Force register providers
  const { registerAllProviders } = await import("@/Lib/ProviderRegistry");
  registerAllProviders();

  const settings = getSettings();
  const paddleConfig = settings.ocr.providers.find((p) => p.provider === "paddleocr");

  if (paddleConfig == null || !paddleConfig.enabled) {
    console.log("PaddleOCR not configured/enabled. Exiting.");
    return;
  }

  console.log("Using PaddleOCR provider directly.\n");

  const paddleOcr = getOcrProvider("paddleocr");

  for (const pdf of TEST_PDFS) {
    console.log(`--- ${pdf.label} (${pdf.pages}p) ---`);
    const absPath = require("path").join(process.cwd(), pdf.file);

    const t0 = performance.now();
    try {
      const regions = await paddleOcr(paddleConfig, absPath);
      const elapsed = performance.now() - t0;

      let chars = 0;
      let text = 0;
      let table = 0;
      for (const r of regions) {
        chars += (r as ContentRegion).content?.length ?? 0;
        if ((r as ContentRegion).type === "text") text++;
        else if ((r as ContentRegion).type === "table") table++;
      }

      console.log(`  Time: ${(elapsed / 1000).toFixed(1)}s (${(elapsed / pdf.pages).toFixed(0)}ms/page)`);
      console.log(`  Regions: ${regions.length} (${text}T ${table}tbl)  Chars: ${chars}`);
    } catch (err) {
      const elapsed = performance.now() - t0;
      console.log(`  FAILED after ${(elapsed / 1000).toFixed(1)}s: ${(err as Error).message.slice(0, 100)}`);
    }
    console.log();
  }
}

main().catch(console.error);
