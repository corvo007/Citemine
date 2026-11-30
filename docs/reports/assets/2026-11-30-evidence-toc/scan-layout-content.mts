// Run the layout model over every page of every library PDF and record each `content` (table of contents) box with
// the text inside it. Appends per PDF to content.jsonl and progress.jsonl, so a rerun resumes where it stopped.
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { docext } from "@/Lib/Native/Docext";
import { warmUpLocalExtraction } from "@/Providers/OCR/LocalExtractor";
import { removeOverlappingDetections } from "@/Providers/OCR/DetectionText";
import { PDF_RENDER_ZOOM as Z } from "@/Lib/Pipeline/PipelineConstants";
const [dirArg, out] = process.argv.slice(2) as [string, string];
const dir = resolve(dirArg);
const progress = join(out, "progress.jsonl");
const done = new Set(existsSync(progress) ? readFileSync(progress, "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { pdf: string }).pdf) : []);
await warmUpLocalExtraction();
const pdfs = readdirSync(dir).filter((f) => f.endsWith(".pdf")).sort();
const started = Date.now();
let pagesDone = 0;
for (const [n, file] of pdfs.entries()) {
  if (done.has(file)) continue;
  const pdf = join(dir, file);
  let pages = 0, boxes = 0, errors = 0;
  try { pages = docext().getPageCount(pdf); } catch { errors++; }
  for (let p = 0; p < pages; p++) {
    try {
      const page = docext().extractPage(pdf, p, Z);
      const dets = removeOverlappingDetections(await docext().detectLayout(page.rgbBuffer, page.width, page.height, 0.25));
      for (const d of dets.filter((d) => d.label === "content")) {
        boxes++;
        const [x1, y1, x2, y2] = d.box.map((v) => v / Z) as [number, number, number, number];
        const text = page.blocks.flatMap((b) => b.lines).filter((l) => l.bbox.x1 >= x1 - 2 && l.bbox.x2 <= x2 + 2 && l.bbox.y1 >= y1 - 2 && l.bbox.y2 <= y2 + 2).map((l) => l.text).join("\n");
        appendFileSync(join(out, "content.jsonl"), JSON.stringify({ pdf: file, page: p + 1, pages, score: Number(d.score.toFixed(3)), box: [x1, y1, x2, y2].map(Math.round), text: text.slice(0, 1500) }) + "\n");
      }
    } catch { errors++; }
    pagesDone++;
  }
  appendFileSync(progress, JSON.stringify({ pdf: file, pages, boxes, errors }) + "\n");
  if ((n + 1) % 25 === 0) console.log(`${n + 1}/${pdfs.length} pdfs, ${pagesDone} pages this run, ${Math.round((Date.now() - started) / 1000)} s`);
}
console.log("COMPLETE", pagesDone, "pages this run", Math.round((Date.now() - started) / 1000), "s");
process.exit(0);
