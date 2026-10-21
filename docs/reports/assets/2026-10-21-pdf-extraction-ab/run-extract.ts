/** A/B runner: extract every PDF in PDF_DIR with this worktree's LocalExtractor; write regions + timing. */
import { readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
const [pdfDir, outDir] = process.argv.slice(2) as [string, string];
mkdirSync(outDir, { recursive: true });
for (const file of readdirSync(pdfDir).filter((f) => f.endsWith(".pdf")).sort()) {
  if (existsSync(join(outDir, file.replace(".pdf", ".json"))) || existsSync(join(outDir, file.replace(".pdf", ".fail")))) continue;
  const started = performance.now();
  try {
    const regions = await extractWithLocalDocling(join(pdfDir, file), { skipImages: true });
    const seconds = (performance.now() - started) / 1000;
    const pages = new Set(regions.map((r) => r.pageNum)).size;
    writeFileSync(join(outDir, file.replace(".pdf", ".json")), JSON.stringify({ seconds, regions: regions.map((r) => ({ type: r.type, pageNum: r.pageNum, caption: r.caption, content: r.content, layoutLabel: r.layoutLabel })) }));
    console.log("DONE", file, seconds.toFixed(1) + "s", regions.length, "regions", pages, "pages");
  } catch (e) {
    writeFileSync(join(outDir, file.replace(".pdf", ".fail")), (e as Error).message);
    console.log("FAIL", file, (e as Error).message.slice(0, 200));
  }
}
