import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import { parsePdfWithGlmOcr } from "@/Providers/OCR/GlmOcr";

initializeDatabase();
const s = getSettings();
const glm = s.ocr.providers.find((p) => p.provider === "glm_ocr") as { apiKey: string; timeoutMs: number } | undefined;
if (!glm?.apiKey) { console.log("No GLM-OCR apiKey configured"); process.exit(1); }

const pdfPath = process.argv[2] ?? "data/papers/fb4df6f47a6f2f6bfd2d2d4c41d8e3d91a5b6a16c56134ec05917e87f386c6d7.pdf";
console.log("PDF:", pdfPath);

try {
  const regions = await parsePdfWithGlmOcr(glm.apiKey, pdfPath, glm.timeoutMs ?? 120000);
  const textRegions = regions.filter((r) => r.type === "text");
  console.log("\nTotal regions:", regions.length);
  console.log("Text regions:", textRegions.length);
  const avg = Math.round(textRegions.reduce((s, r) => s + r.content.length, 0) / Math.max(textRegions.length, 1));
  console.log("Avg text length:", avg);

  const bins = [0, 0, 0, 0, 0];
  for (const r of textRegions) {
    const l = r.content.length;
    if (l < 50) bins[0]++;
    else if (l < 200) bins[1]++;
    else if (l < 500) bins[2]++;
    else if (l < 1000) bins[3]++;
    else bins[4]++;
  }
  console.log("<50:", bins[0], " 50-200:", bins[1], " 200-500:", bins[2], " 500-1k:", bins[3], " 1k+:", bins[4]);

  console.log("\nTop 3 longest:");
  const sorted = [...textRegions].sort((a, b) => b.content.length - a.content.length);
  for (const r of sorted.slice(0, 3)) {
    console.log("  " + r.content.length + "c [" + (r.caption ?? "") + "] " + r.content.slice(0, 100));
  }
  console.log("\nFirst 3:");
  for (const r of textRegions.slice(0, 3)) {
    console.log("  " + r.content.length + "c [" + (r.caption ?? "") + "] " + r.content.slice(0, 100));
  }
} catch (err) {
  console.log("Failed:", (err as Error).message);
}
process.exit(0);
