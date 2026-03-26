/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Quality inspection: check extraction content for common issues.
 * - Page headers/footers leaking into content
 * - Empty or broken text
 * - Abstract handling
 * - Table content
 * - Image detection
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { shutdownRenderPool } from "@/Lib/PdfRenderPool";
import type { ContentRegion } from "@/Types/Retrieval";

const TESTS = [
  { file: "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf", label: "chinese_bio", pages: 7 },
  { file: "data/papers/4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", label: "physics_math", pages: 13 },
  { file: "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", label: "protein_tbl", pages: 16 },
];

function inspect(label: string, regions: ContentRegion[]) {
  console.log(`\n═══ ${label} ═══`);
  console.log(`Regions: ${regions.length}`);

  // Type breakdown
  const types = new Map<string, number>();
  for (const r of regions) types.set(r.type, (types.get(r.type) ?? 0) + 1);
  console.log(`Types: ${[...types.entries()].map(([k, v]) => `${v}x${k}`).join(", ")}`);

  // Page 0 (title page) — check for abstract
  const page0 = regions.filter((r) => r.pageNum === 0);
  console.log(`\nPage 0 (title page): ${page0.length} regions`);
  for (const r of page0.slice(0, 8)) {
    const preview = r.content.slice(0, 100).replace(/\n/g, " ");
    console.log(`  [${r.type.padEnd(5)}] caption=${(r.caption ?? "null").slice(0, 25).padEnd(25)} "${preview}${r.content.length > 100 ? "..." : ""}"`);
  }

  // Check for page headers/footers leaking
  const headerFooter = regions.filter((r) => {
    const t = r.content.toLowerCase();
    return t.includes("page ") && t.length < 20;
  });
  if (headerFooter.length > 0) {
    console.log(`\n⚠️ Possible page header/footer leak: ${headerFooter.length} regions`);
    for (const r of headerFooter.slice(0, 3)) {
      console.log(`  p${r.pageNum}: "${r.content}"`);
    }
  } else {
    console.log(`\n✓ No page header/footer leak detected`);
  }

  // Empty text regions
  const emptyText = regions.filter((r) => r.type === "text" && r.content.trim().length === 0);
  const totalText = regions.filter((r) => r.type === "text").length;
  console.log(`Empty text regions: ${emptyText.length}/${totalText} (${((emptyText.length / Math.max(totalText, 1)) * 100).toFixed(0)}%)`);

  // Tables
  const tables = regions.filter((r) => r.type === "table");
  if (tables.length > 0) {
    console.log(`\nTables: ${tables.length}`);
    for (let i = 0; i < Math.min(tables.length, 2); i++) {
      const t = tables[i]!;
      const lines = t.content.split("\n");
      console.log(`  Table ${i + 1} (p${t.pageNum}): ${lines.length} lines`);
      for (const line of lines.slice(0, 3)) {
        console.log(`    ${line.slice(0, 100)}`);
      }
    }
  }

  // Images
  const images = regions.filter((r) => r.type === "image");
  console.log(`Images: ${images.length}`);

  // Sample middle page
  const midPage = Math.floor(regions[regions.length - 1]!.pageNum / 2);
  const midRegions = regions.filter((r) => r.pageNum === midPage && r.type === "text");
  if (midRegions.length > 0) {
    console.log(`\nMiddle page (p${midPage}): ${midRegions.length} text regions`);
    for (const r of midRegions.slice(0, 3)) {
      console.log(`  "${r.content.slice(0, 100).replace(/\n/g, " ")}${r.content.length > 100 ? "..." : ""}"`);
    }
  }
}

async function main() {
  for (const test of TESTS) {
    const regions = await extractWithLocalDocling(test.file, { enableTableRecognition: true });
    inspect(test.label, regions);
  }
  await shutdownRenderPool();
}

main().catch(console.error);
