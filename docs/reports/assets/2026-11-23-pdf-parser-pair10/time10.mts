/** Time local extraction per paper after warm-up; print per-paper seconds/pages and per-stage ms per page. */
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extractWithLocalDocling, warmUpLocalExtraction } from "@/Providers/OCR/LocalExtractor";

const [pdfDir, out] = process.argv.slice(2) as [string, string];
const t0 = performance.now();
await warmUpLocalExtraction();
const warm = (performance.now() - t0) / 1000;
const papers: { file: string; seconds: number; pages: number; regions: number }[] = [];
const stages = new Map<string, number>();
for (const file of readdirSync(pdfDir).filter((f) => f.endsWith(".pdf")).sort()) {
  const start = performance.now();
  const { regions, timings } = await extractWithLocalDocling(join(pdfDir, file), { skipImages: true });
  const seconds = (performance.now() - start) / 1000;
  const pages = timings.filter((t) => t.name === "ocr:page").length;
  for (const t of timings) stages.set(t.name, (stages.get(t.name) ?? 0) + t.durationMs);
  papers.push({ file, seconds, pages, regions: regions.length });
  console.log("DONE", file, seconds.toFixed(2) + "s", pages, "pages", regions.length, "regions");
}
const totalPages = papers.reduce((n, p) => n + p.pages, 0);
const totalSeconds = papers.reduce((n, p) => n + p.seconds, 0);
const perStage = Object.fromEntries([...stages].map(([k, v]) => [k, +(v / totalPages).toFixed(1)]));
writeFileSync(out, JSON.stringify({ warmUpSeconds: warm, totalPages, totalSeconds, papers, msPerPageByStage: perStage }, null, 1));
console.log(`warm-up ${warm.toFixed(1)} s; ${totalPages} pages in ${totalSeconds.toFixed(1)} s = ${((totalSeconds / totalPages) * 1000).toFixed(0)} ms/page`);
console.log(JSON.stringify(perStage));
