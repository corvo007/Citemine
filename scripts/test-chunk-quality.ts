/**
 * Validation script for chunk quality redesign (Fix 1-5).
 * Tests each OCR pipeline on the same small PDF, verifying:
 * - pageNum distribution (not all 0)
 * - Region type routing (table/image/text)
 * - Reference content filtering
 * - HTML tag stripping
 */
import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import type { ContentRegion } from "@/Types/Retrieval";

initializeDatabase();
const s = getSettings();

// Use the 7-page Chinese bio paper (small, fast)
const PDF = process.argv[2] ?? "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf";
console.log("PDF:", PDF, "\n");

function report(label: string, regions: ContentRegion[]) {
  console.log(`=== ${label} ===`);
  console.log(`Total regions: ${regions.length}`);

  // Type distribution
  const types = new Map<string, number>();
  for (const r of regions) types.set(r.type, (types.get(r.type) ?? 0) + 1);
  console.log("Types:", [...types.entries()].map(([k, v]) => `${k}=${v}`).join(", "));

  // pageNum distribution
  const pages = new Map<number, number>();
  for (const r of regions) pages.set(r.pageNum, (pages.get(r.pageNum) ?? 0) + 1);
  const pageKeys = [...pages.keys()].sort((a, b) => a - b);
  const allPage0 = pageKeys.length === 1 && pageKeys[0] === 0;
  console.log(`Pages: ${pageKeys.length} distinct (${allPage0 ? "⚠ ALL PAGE 0" : "✅ distributed"})`,
    pageKeys.length <= 10 ? pageKeys.map(p => `p${p}=${pages.get(p)}`).join(", ") : `p${pageKeys[0]}..p${pageKeys[pageKeys.length-1]}`);

  // Check for HTML pollution in text regions
  const textRegions = regions.filter(r => r.type === "text");
  const htmlPolluted = textRegions.filter(r => /<(?:div|img|table|style|script)[^>]*>/i.test(r.content));
  console.log(`HTML pollution: ${htmlPolluted.length === 0 ? "✅ none" : `⚠ ${htmlPolluted.length} text regions with HTML tags`}`);
  for (const r of htmlPolluted.slice(0, 2)) {
    console.log(`  "${r.content.slice(0, 100)}..."`);
  }

  // Check for reference content in text regions
  const refLike = textRegions.filter(r => {
    const lines = r.content.split("\n").filter(l => l.trim().length > 0);
    if (lines.length < 3) return false;
    let m = 0;
    for (const l of lines) if (/^\s*(?:\[\d+\]|\(\d+\))/.test(l) || /[A-Z][a-z]+.*\d{4}/.test(l) || /10\.\d{4,9}\//.test(l)) m++;
    return m / lines.length >= 0.5;
  });
  console.log(`Reference chunks: ${refLike.length === 0 ? "✅ none" : `⚠ ${refLike.length} reference-like text regions`}`);

  // Image regions with imagePath
  const imgRegions = regions.filter(r => r.type === "image");
  const imgWithPath = imgRegions.filter(r => r.imagePath !== null);
  console.log(`Images: ${imgRegions.length} total, ${imgWithPath.length} with local path`);

  // Short text regions (<80 chars) — should be filtered at projection
  const shortText = textRegions.filter(r => r.content.length < 80);
  console.log(`Short text (<80): ${shortText.length}`);

  console.log();
}

// Test each provider
const providers = s.ocr.providers.filter(p => p.enabled);
console.log("Enabled OCR providers:", providers.map(p => p.provider).join(", "), "\n");

for (const config of providers) {
  if (config.provider === "local_docling") continue; // test separately
  try {
    const { adapter } = await import(`@/Providers/OCR/${
      config.provider === "paddleocr" ? "PaddleOCR" :
      config.provider === "glm_ocr" ? "GlmOcr" :
      config.provider === "mineru" ? "MinerU" : config.provider
    }`);
    const t0 = performance.now();
    const regions = await adapter.parse(config, PDF, {});
    const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
    console.log(`[${config.provider}] ${elapsed}s`);
    report(config.provider, regions);
  } catch (err) {
    console.log(`[${config.provider}] FAILED: ${(err as Error).message.slice(0, 150)}\n`);
  }
}

// Test LocalExtractor
try {
  const { extractWithLocalDocling } = await import("@/Providers/OCR/LocalExtractor");
  const t0 = performance.now();
  const regions = await extractWithLocalDocling(PDF, { enableTableRecognition: false });
  const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`[local_docling] ${elapsed}s`);
  report("local_docling", regions);
} catch (err) {
  console.log(`[local_docling] FAILED: ${(err as Error).message.slice(0, 150)}\n`);
}

// Cleanup
const { shutdownRenderPool } = await import("@/Lib/PdfRenderPool");
await shutdownRenderPool().catch(() => {});
process.exit(0);
