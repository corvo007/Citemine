/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Test each OCR API on one small paper (chinese_bio, 7 pages).
 * No pipes — direct output.
 */

import { join } from "node:path";

const PDF = join(process.cwd(), "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf");
const LABEL = "chinese_bio (7p)";

async function main() {
  // Initialize providers
  const { registerAllProviders, getOcrProvider } = await import("@/Lib/ProviderRegistry");
  const { getSettings } = await import("@/Services/Settings");
  registerAllProviders();

  const settings = getSettings();
  const providers = settings.ocr.providers.filter((p) => p.enabled && p.provider !== "local_docling");

  console.log(`Testing ${providers.length} OCR APIs on ${LABEL}`);
  console.log(`PDF: ${PDF}\n`);

  for (const config of providers) {
    console.log(`--- ${config.provider} ---`);
    const factory = getOcrProvider(config.provider);

    const t0 = performance.now();
    try {
      const regions = await factory(config, PDF);
      const elapsed = performance.now() - t0;

      let chars = 0;
      let text = 0;
      let table = 0;
      for (const r of regions) {
        chars += r.content.length;
        if (r.type === "text") text++;
        else if (r.type === "table") table++;
      }

      console.log(`  OK: ${(elapsed / 1000).toFixed(1)}s  ${regions.length}r  ${chars}ch  ${text}T ${table}tbl`);
      console.log(`  Per-page: ${(elapsed / 7).toFixed(0)}ms`);

      // Sample first text region
      const firstText = regions.find((r) => r.type === "text" && r.content.length > 20);
      if (firstText != null) {
        console.log(`  Sample: "${firstText.content.slice(0, 80)}..."`);
      }
    } catch (err) {
      const elapsed = performance.now() - t0;
      console.log(`  FAILED (${(elapsed / 1000).toFixed(1)}s): ${(err as Error).message.slice(0, 150)}`);
    }
    console.log();
  }

  // Also test local for comparison
  console.log("--- local_docling (GPU) ---");
  const { extractWithLocalDocling } = await import("@/Providers/OCR/LocalExtractor");
  const t0 = performance.now();
  const localRegions = await extractWithLocalDocling(
    "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf",
    { enableTableRecognition: false },
  );
  const elapsed = performance.now() - t0;
  let chars = 0;
  for (const r of localRegions) chars += r.content.length;
  console.log(`  OK: ${(elapsed / 1000).toFixed(1)}s  ${localRegions.length}r  ${chars}ch`);
  console.log(`  Per-page: ${(elapsed / 7).toFixed(0)}ms`);

  const { shutdownRenderPool } = await import("@/Lib/PdfRenderPool");
  await shutdownRenderPool();
}

main().catch(console.error);
