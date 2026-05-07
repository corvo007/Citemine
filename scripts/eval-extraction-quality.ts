/**
 * Extract 10 random PDFs using the local OCR pipeline and dump full content
 * for manual quality evaluation.
 *
 * Output: data/eval-extraction/ with one .md file per paper containing all regions.
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

async function main() {
  const outDir = join(process.cwd(), "data", "eval-extraction");
  mkdirSync(outDir, { recursive: true });

  const allPdfs = readdirSync(join(process.cwd(), "data", "papers"))
    .filter((f) => f.endsWith(".pdf"));

  const shuffled = allPdfs.sort(() => Math.random() - 0.5);
  const selected = shuffled.slice(0, 10);

  console.log(`Selected ${selected.length} PDFs for extraction evaluation\n`);

  const summary: Array<{
    idx: number;
    file: string;
    pages: number;
    regions: number;
    textRegions: number;
    tables: number;
    images: number;
    totalChars: number;
    timeMs: number;
    error?: string;
  }> = [];

  for (let i = 0; i < selected.length; i++) {
    const file = selected[i]!;
    const pdfPath = join("data", "papers", file);
    const hash = file.replace(".pdf", "");
    console.log(`[${i + 1}/10] ${hash.slice(0, 16)}...`);

    try {
      const start = performance.now();
      const regions = await extractWithLocalDocling(pdfPath, {
        enableTableRecognition: true,
        tableRecognizer: "slanet",
      });
      const elapsed = performance.now() - start;

      const textRegions = regions.filter((r) => r.type === "text");
      const tables = regions.filter((r) => r.type === "table");
      const images = regions.filter((r) => r.type === "image");
      const totalChars = regions.reduce((s, r) => s + r.content.length, 0);
      const pageNums = new Set(regions.map((r) => r.pageNum));

      console.log(`  ${pageNums.size}p | ${regions.length} regions (${textRegions.length} text, ${tables.length} tbl, ${images.length} img) | ${totalChars} chars | ${(elapsed / 1000).toFixed(1)}s`);

      // Write full content markdown
      const lines: string[] = [];
      lines.push(`# Extraction: ${hash}\n`);
      lines.push(`- **Pages**: ${pageNums.size}`);
      lines.push(`- **Regions**: ${regions.length} (text: ${textRegions.length}, table: ${tables.length}, image: ${images.length})`);
      lines.push(`- **Total chars**: ${totalChars}`);
      lines.push(`- **Time**: ${(elapsed / 1000).toFixed(1)}s`);
      lines.push(`- **PDF**: \`data/papers/${file}\`\n`);
      lines.push(`---\n`);

      let curPage = -1;
      for (const r of regions) {
        if (r.pageNum !== curPage) {
          curPage = r.pageNum;
          lines.push(`\n## Page ${curPage + 1}\n`);
        }

        const label = `[${r.type}/${r.layoutLabel}]`;
        const captionInfo = r.caption ? ` caption="${r.caption}"` : "";
        lines.push(`### ${label}${captionInfo} (${r.content.length} chars)\n`);

        // Full content, no truncation
        lines.push(r.content);
        lines.push("");
      }

      const outFile = join(outDir, `${String(i + 1).padStart(2, "0")}_${hash.slice(0, 16)}.md`);
      writeFileSync(outFile, lines.join("\n"), "utf-8");

      summary.push({
        idx: i + 1,
        file,
        pages: pageNums.size,
        regions: regions.length,
        textRegions: textRegions.length,
        tables: tables.length,
        images: images.length,
        totalChars,
        timeMs: Math.round(elapsed),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 120) : String(err);
      console.log(`  ERROR: ${msg}`);
      summary.push({
        idx: i + 1,
        file,
        pages: 0,
        regions: 0,
        textRegions: 0,
        tables: 0,
        images: 0,
        totalChars: 0,
        timeMs: 0,
        error: msg,
      });
    }
  }

  // Summary
  console.log("\n\n━━━ Summary ━━━\n");
  console.log("#  │ Pages │ Regions │ Text │ Tbl │ Img │ Total Chars │   Time │ File");
  console.log("───┼───────┼─────────┼──────┼─────┼─────┼─────────────┼────────┼─────");
  for (const r of summary) {
    if (r.error) {
      console.log(`${String(r.idx).padStart(2)} │ ERROR: ${r.error.slice(0, 70)}`);
    } else {
      console.log(
        `${String(r.idx).padStart(2)} │ ${String(r.pages).padStart(5)} │ ${String(r.regions).padStart(7)} │ ${String(r.textRegions).padStart(4)} │ ${String(r.tables).padStart(3)} │ ${String(r.images).padStart(3)} │ ${String(r.totalChars).padStart(11)} │ ${(r.timeMs / 1000).toFixed(1).padStart(5)}s  │ ${r.file.slice(0, 16)}...`,
      );
    }
  }

  const successful = summary.filter((r) => !r.error);
  const errors = summary.filter((r) => r.error);
  console.log(`\n${successful.length}/${summary.length} success | ${errors.length} errors`);
  console.log(`Output: ${outDir}/`);

  writeFileSync(join(outDir, "_summary.json"), JSON.stringify(summary, null, 2), "utf-8");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
