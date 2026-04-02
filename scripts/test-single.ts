import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { readdirSync } from "fs";

const prefix = process.argv[2] ?? "2e41bbd0d74c";
const file = readdirSync("data/papers").find((f) => f.startsWith(prefix));
if (!file) { console.log("not found: " + prefix); process.exit(1); }

async function main() {
  const regions = await extractWithLocalDocling("data/papers/" + file);
  const text = regions.filter((r) => r.type === "text");
  const avg = text.length > 0 ? Math.round(text.reduce((s, r) => s + r.content.length, 0) / text.length) : 0;
  console.log(`${regions.length} regions (${text.length} text), avg ${avg} chars`);

  const byPage = new Map<number, typeof regions>();
  for (const r of regions) {
    if (!byPage.has(r.pageNum)) byPage.set(r.pageNum, []);
    byPage.get(r.pageNum)!.push(r);
  }

  for (const [pn, pr] of [...byPage.entries()].slice(0, 4)) {
    console.log(`\nPage ${pn + 1}: ${pr.length} regions`);
    for (const r of pr.slice(0, 6)) {
      console.log(`  [${r.layoutLabel}] ${r.content.length}c: ${r.content.replace(/\n/g, " ").slice(0, 80)}`);
    }
    if (pr.length > 6) console.log(`  ... +${pr.length - 6} more`);
  }
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
