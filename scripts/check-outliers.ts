import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { readdirSync } from "fs";

const OUTLIERS = ["e1b75757c6b2", "4d253f9ccba0", "658eb6ee72c6", "0571786298ba"];

async function main() {
  for (const hash of OUTLIERS) {
    const files = readdirSync("data/papers").filter((f) => f.startsWith(hash));
    if (files.length === 0) { console.log(`${hash}: not found`); continue; }

    const pdfPath = `data/papers/${files[0]}`;
    console.log(`\n${"=".repeat(60)}`);
    console.log(`${hash}`);
    console.log(`${"=".repeat(60)}`);

    try {
      const regions = await extractWithLocalDocling(pdfPath);

      // Group by page
      const byPage = new Map<number, typeof regions>();
      for (const r of regions) {
        if (!byPage.has(r.pageNum)) byPage.set(r.pageNum, []);
        byPage.get(r.pageNum)!.push(r);
      }

      // Show first 3 pages
      let shown = 0;
      for (const [pageNum, pageRegions] of byPage) {
        if (shown >= 3) break;
        console.log(`\n--- Page ${pageNum + 1} (${pageRegions.length} regions) ---`);
        for (const r of pageRegions.slice(0, 8)) {
          const tag = `${r.type}/${r.layoutLabel}`;
          const text = r.content.replace(/\n/g, " ").slice(0, 100);
          const suffix = r.content.length > 100 ? "..." : "";
          console.log(`  [${tag}] ${r.content.length}c | ${text}${suffix}`);
        }
        if (pageRegions.length > 8) console.log(`  ... +${pageRegions.length - 8} more`);
        shown++;
      }

      // Check for interleaving: find regions where text suddenly switches topic mid-region
      const textRegions = regions.filter((r) => r.type === "text" && r.content.length > 50);
      const suspicious = textRegions.filter((r) => {
        // Check for mixing left/right column content (sudden x-coordinate jumps in lines)
        if (r.lines.length < 2) return false;
        const xs = r.lines.map((l) => l.bbox.x1);
        const maxJump = Math.max(...xs.slice(1).map((x, i) => Math.abs(x - xs[i]!)));
        return maxJump > 100; // >100pt jump = likely column mixing
      });
      if (suspicious.length > 0) {
        console.log(`\n⚠ ${suspicious.length} regions with suspicious x-jumps (possible column mixing)`);
      }
    } catch (err) {
      console.log(`  ERROR: ${(err as Error).message.slice(0, 100)}`);
    }
  }
}

main().catch(console.error);
