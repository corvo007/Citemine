import { extractStructuredPage } from "@/Lib/PdfTextExtractor";
import { readdirSync } from "fs";

const prefix = process.argv[2] ?? "2e41bbd0d74c";
const file = readdirSync("data/papers").find((f) => f.startsWith(prefix));
if (!file) { console.log("not found"); process.exit(1); }
const path = "data/papers/" + file;

// Check font sizes across first 5 pages
const fontSizes: number[] = [];
for (let p = 0; p < Math.min(5, 10); p++) {
  try {
    const sp = extractStructuredPage(path, p);
    for (const block of sp.blocks) {
      for (const line of block.lines) {
        if (line.font) fontSizes.push(Math.round(line.font.size * 2) / 2);
      }
    }
  } catch { break; }
}

// Frequency
const freq = new Map<number, number>();
for (const s of fontSizes) freq.set(s, (freq.get(s) ?? 0) + 1);
console.log("Font size frequency (rounded to 0.5):");
for (const [s, c] of [...freq.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${s}pt: ${c} lines`);
}

// Mode
let modeSize = 10, modeCount = 0;
for (const [s, c] of freq) { if (c > modeCount) { modeSize = s; modeCount = c; } }
console.log(`\nMode (medianBodySize): ${modeSize}pt`);
console.log(`Heading threshold: ${modeSize * 1.25}pt`);

// Show page 2 blocks with their raw font info
const p2 = extractStructuredPage(path, 1);
console.log(`\nPage 2: ${p2.blocks.length} blocks`);
for (let i = 0; i < Math.min(10, p2.blocks.length); i++) {
  const b = p2.blocks[i]!;
  const text = b.lines.map(l => l.text).join(" ").slice(0, 40);
  const font = b.lines[0]?.font;
  const sz = font?.size?.toFixed(1) ?? "?";
  const wt = font?.weight ?? "?";
  const isHeading = font ? (font.size > modeSize * 1.25 || font.weight === "bold") : false;
  console.log(`  B${i} sz=${sz} wt=${wt} heading=${isHeading} | ${text}`);
}

process.exit(0);
