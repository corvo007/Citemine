/**
 * extract.mts plus each region's lines, for comparing where headings land between two runs.
 *   npx tsx ../layout-eval/scripts/extract-heads.mts <pdf dir> <out dir>
 */
import { readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
const [pdfDir, outDir] = process.argv.slice(2) as [string, string];
mkdirSync(outDir, { recursive: true });
for (const file of readdirSync(pdfDir).filter((f) => f.endsWith(".pdf")).sort()) {
  const out = join(outDir, file.replace(/\.pdf$/, ".json")),
    fail = join(outDir, file.replace(/\.pdf$/, ".fail"));
  if (existsSync(out) || existsSync(fail)) continue;
  const started = performance.now();
  try {
    const { regions } = await extractWithLocalDocling(join(pdfDir, file), { skipImages: true });
    const seconds = (performance.now() - started) / 1000;
    writeFileSync(
      out,
      JSON.stringify({
        seconds,
        regions: regions.map((r) => ({
          type: r.type,
          pageNum: r.pageNum,
          caption: r.caption,
          content: r.content,
          layoutLabel: r.layoutLabel,
          issue: r.extractionIssue ?? null,
          bbox: r.bbox,
          lines: r.lines.map((l) => l.text),
        })),
      }),
    );
    console.log("DONE", file, seconds.toFixed(1) + "s", regions.length, "regions");
  } catch (e) {
    writeFileSync(fail, (e as Error).message);
    console.log("FAIL", file, (e as Error).message.slice(0, 200));
  }
}
process.exit(0);
