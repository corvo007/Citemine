import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import { parsePdfWithPaddleOcr } from "@/Providers/OCR/PaddleOCR";

initializeDatabase();
const s = getSettings();
const PDF = "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf";
const paddle = s.ocr.providers.find(p => p.provider === "paddleocr") as { serviceUrl: string; token: string };
const regions = await parsePdfWithPaddleOcr(paddle.serviceUrl, paddle.token, PDF);

// Show the reference-like region
for (const r of regions.filter(r => r.type === "text")) {
  const lines = r.content.split("\n").filter(l => l.trim().length > 0);
  if (lines.length < 3) continue;
  let m = 0;
  for (const l of lines) if (/^\s*(?:\[\d+\]|\(\d+\))/.test(l) || /[A-Z][a-z]+.*\d{4}/.test(l) || /10\.\d{4,9}\//.test(l)) m++;
  if (m / lines.length >= 0.5) {
    console.log(`Reference-like region (page ${r.pageNum}, ${lines.length} lines, ${m} matches = ${(m/lines.length*100).toFixed(0)}%):`);
    console.log(r.content.slice(0, 500));
    console.log("...\n");
  }
}
process.exit(0);
