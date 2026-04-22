import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import { isReferenceContent } from "@/Lib/ChunkFilter";
import type { ContentRegion } from "@/Types/Retrieval";

initializeDatabase();
const s = getSettings();
const PDF = process.argv[2] ?? "data/papers/d11e2be1f2daa9f1c8dd99a8b053f7e20cf3370d3fb7fc9ae1a97ce5546f86c5.pdf";

// Test with MinerU (has 3 reference-like)
const mineru = s.ocr.providers.find(p => p.provider === "mineru");
if (!mineru) { console.log("No MinerU"); process.exit(1); }
const { adapter } = await import("@/Providers/OCR/MinerU");
const regions = await adapter.parse(mineru, PDF, {});

const textRegions = regions.filter((r: ContentRegion) => r.type === "text");
console.log(`Total text regions: ${textRegions.length}\n`);

// Show regions that the TEST script flags (50% line density) vs actual isReferenceContent (80% char density)
for (const r of textRegions) {
  const lines = r.content.split("\n").filter((l: string) => l.trim().length > 0);
  if (lines.length < 3) continue;

  // Test script's loose check (50% line density)
  let m = 0;
  for (const l of lines) if (/^\s*(?:\[\d+\]|\(\d+\))/.test(l) || /[A-Z][a-z]+.*\d{4}/.test(l) || /10\.\d{4,9}\//.test(l)) m++;
  const looseDensity = m / lines.length;

  // Actual isReferenceContent check
  const actualRef = isReferenceContent(r.content);

  if (looseDensity >= 0.5 || actualRef) {
    console.log(`Page ${r.pageNum} | ${lines.length} lines | test=${(looseDensity*100).toFixed(0)}% | actual=${actualRef ? "FILTERED" : "KEPT"}`);
    console.log(`  First 200 chars: ${r.content.slice(0, 200)}`);
    console.log();
  }
}
process.exit(0);
