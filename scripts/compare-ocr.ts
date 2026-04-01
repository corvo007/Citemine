/**
 * Compare OCR provider Markdown outputs for a single PDF.
 * Usage: npx tsx scripts/compare-ocr.ts <pdf-path>
 */
import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import { parsePdfWithMineru } from "@/Providers/OCR/Mineru";
import { parsePdfWithPaddleOcr } from "@/Providers/OCR/PaddleOCR";
import { writeFileSync } from "node:fs";

initializeDatabase();

const pdfPath = process.argv[2];
if (!pdfPath) { console.log("Usage: compare-ocr.ts <pdf-path>"); process.exit(1); }

const settings = getSettings();

async function main() {
  console.log("PDF:", pdfPath);
  console.log("---\n");

  // MinerU
  try {
    const mineruConfig = settings.ocr.providers.find(p => p.provider === "mineru");
    if (mineruConfig && "token" in mineruConfig) {
      console.log("Running MinerU...");
      const regions = await parsePdfWithMineru(pdfPath!, (mineruConfig as any).token, (mineruConfig as any).modelVersion, (mineruConfig as any).apiUrl);
      const textRegions = regions.filter(r => r.type === "text");
      console.log(`MinerU: ${regions.length} regions, ${textRegions.length} text, avg ${Math.round(textRegions.reduce((s,r) => s + r.content.length, 0) / textRegions.length)} chars`);
      console.log("First 3 text regions:");
      for (const r of textRegions.slice(0, 3)) {
        console.log(`  [${r.caption ?? ""}] ${r.content.slice(0, 120)}...`);
      }
      // Save full output
      writeFileSync("/tmp/mineru-regions.json", JSON.stringify(textRegions.map(r => ({ caption: r.caption, len: r.content.length, preview: r.content.slice(0, 200) })), null, 2));
      console.log("Saved: /tmp/mineru-regions.json\n");
    }
  } catch (err) { console.log("MinerU failed:", (err as Error).message, "\n"); }

  // PaddleOCR
  try {
    const paddleConfig = settings.ocr.providers.find(p => p.provider === "paddleocr");
    if (paddleConfig && "serviceUrl" in paddleConfig) {
      console.log("Running PaddleOCR...");
      const regions = await parsePdfWithPaddleOcr((paddleConfig as any).serviceUrl, (paddleConfig as any).token ?? "", pdfPath!);
      const textRegions = regions.filter(r => r.type === "text");
      console.log(`PaddleOCR: ${regions.length} regions, ${textRegions.length} text, avg ${Math.round(textRegions.reduce((s,r) => s + r.content.length, 0) / textRegions.length)} chars`);
      console.log("First 3 text regions:");
      for (const r of textRegions.slice(0, 3)) {
        console.log(`  [${r.caption ?? ""}] ${r.content.slice(0, 120)}...`);
      }
      writeFileSync("/tmp/paddle-regions.json", JSON.stringify(textRegions.map(r => ({ caption: r.caption, len: r.content.length, preview: r.content.slice(0, 200) })), null, 2));
      console.log("Saved: /tmp/paddle-regions.json\n");
    }
  } catch (err) { console.log("PaddleOCR failed:", (err as Error).message, "\n"); }

  process.exit(0);
}

main();
