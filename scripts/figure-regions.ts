/**
 * Figure and table regions of local PDF extraction on a fixed sample: which image, chart and table
 * regions each paper yields and which caption each carries, so an extraction change can be compared
 * region by region before and after. Built for the 11-30 caption, page-image and panel fixes
 * (docs/reports/2026-10-23-fulltext-path-audit.md «挂着的问题»); the sample and the snapshot of the
 * code at OCR cache v23 are in docs/reports/assets/2026-11-30-figure-regions/.
 *
 * usage:
 *   npx tsx scripts/figure-regions.ts snapshot <out.json> [extra.pdf ...]  extract the sample (+ extra PDFs)
 *   npx tsx scripts/figure-regions.ts compare <old.json> <new.json>        regions removed, added, recaptioned
 *   npx tsx scripts/figure-regions.ts coverage [extra.pdf ...]             share of the page each embedded image covers
 *   npx tsx scripts/figure-regions.ts layout <pdf> <page> [page ...]       layout detections with reading order
 *
 * Extraction writes figure crops and a compiled layout model under the data directory, so
 * CITEMINE_DATA_DIR must name a scratch directory (reuse it: the model compiles once, ~12 s, ~450 MB).
 * The sample PDFs are read from LIBRARY_DIR (default: the checkout's data/papers).
 * A typical round: snapshot with the old code, change it, snapshot again, compare.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { initLogger } from "@/Lib/Logger";
import { docext } from "@/Lib/Native/Docext";
import { PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";
import { removeOverlappingDetections } from "@/Providers/OCR/DetectionText";
import { warmUpLocalExtraction } from "@/Providers/OCR/LocalExtractor";
import { adapter, stopLocalExtractor } from "@/Providers/OCR/LocalExtractorThread";
import { localDoclingProviderSchema } from "@/Types/ProviderSettings";

const REPO_DIR = join(dirname(new URL(import.meta.url).pathname), "..");
const ASSET_DIR = join(REPO_DIR, "docs/reports/assets/2026-11-30-figure-regions");
const LIBRARY_DIR = process.env["LIBRARY_DIR"] ?? join(REPO_DIR, "data/papers");

const papersSchema = z.object({ papers: z.array(z.object({ hash: z.string() })) });
const regionSchema = z.object({
  page: z.number(),
  type: z.string(),
  box: z.array(z.number()),
  caption: z.string().nullable(),
});
type Region = z.infer<typeof regionSchema>;
const snapshotSchema = z.record(z.string(), z.union([z.array(regionSchema), z.object({ error: z.string() })]));
type Snapshot = z.infer<typeof snapshotSchema>;

/** Refuse a data directory that is the checkout's own: extraction would write crops among the library's media. */
function requireScratchDataDir(): void {
  const dir = process.env["CITEMINE_DATA_DIR"];
  if (dir == null || dir.length === 0) throw new Error("Set CITEMINE_DATA_DIR to a scratch directory.");
  mkdirSync(dir, { recursive: true });
  const own = join(REPO_DIR, "data");
  if (existsSync(own) && realpathSync(dir) === realpathSync(own))
    throw new Error("CITEMINE_DATA_DIR is the checkout's data directory; use a scratch directory.");
}

function samplePdfs(extra: string[]): string[] {
  const { papers } = papersSchema.parse(JSON.parse(readFileSync(join(ASSET_DIR, "papers.json"), "utf8")));
  const pdfs = papers.map((p) => join(LIBRARY_DIR, `${p.hash}.pdf`));
  const missing = pdfs.filter((p) => !existsSync(p));
  if (missing.length > 0) throw new Error(`${missing.length} sample PDFs are not in ${LIBRARY_DIR}: ${missing[0]}`);
  return [...pdfs, ...extra];
}

async function snapshot(out: string, extra: string[]): Promise<void> {
  const config = localDoclingProviderSchema.parse({ provider: "local_docling" });
  const result: Snapshot = {};
  const pdfs = samplePdfs(extra);
  for (const [i, pdf] of pdfs.entries()) {
    const started = performance.now();
    try {
      const regions = await adapter.parse(config, pdf, {});
      result[basename(pdf)] = regions
        .filter((r) => r.type !== "text")
        .map((r) => ({
          page: r.pageNum,
          type: r.type,
          box: [r.bbox.x1, r.bbox.y1, r.bbox.x2, r.bbox.y2].map(Math.round),
          caption: r.caption,
        }));
      console.log(`${i + 1}/${pdfs.length} ${basename(pdf)} ${Math.round(performance.now() - started)} ms`);
    } catch (err) {
      result[basename(pdf)] = { error: err instanceof Error ? err.message : String(err) };
      console.log(
        `${i + 1}/${pdfs.length} ${basename(pdf)} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    writeFileSync(out, JSON.stringify(result, null, 1));
  }
  await stopLocalExtractor();
}

const HEAD = /(?:^|\s)((?:Fig(?:ure)?\.?|Table|Scheme|Chart)\s*S?\d+)\s*[.:|]/gi;
/** Caption labels a region carries ("figure 2", "table 9"); two on one region is the signature of a misplaced caption. */
function heads(caption: string | null): Set<string> {
  return new Set(
    [...(caption ?? "").matchAll(HEAD)].map((m) => (m[1] ?? "").toLowerCase().replace(/^fig(?:ure)?\.?\s*/, "figure ")),
  );
}

const regionsOf = (entry: Snapshot[string] | undefined): Region[] =>
  entry == null || !Array.isArray(entry) ? [] : entry;
const keyOf = (r: Region) => `p${r.page} ${r.type} [${r.box.join(",")}]`;
const short = (caption: string | null, n: number) => (caption ?? "∅").replace(/\s+/g, " ").slice(0, n);

function compare(oldPath: string, newPath: string): void {
  const before = snapshotSchema.parse(JSON.parse(readFileSync(oldPath, "utf8")));
  const after = snapshotSchema.parse(JSON.parse(readFileSync(newPath, "utf8")));
  const stats = (s: Snapshot) => {
    let multi = 0;
    let shared = 0;
    for (const entry of Object.values(s)) {
      const regions = regionsOf(entry);
      multi += regions.filter((r) => heads(r.caption).size >= 2).length;
      const byHead = new Map<string, number>();
      for (const r of regions)
        for (const h of heads(r.caption)) byHead.set(`${r.page} ${h}`, (byHead.get(`${r.page} ${h}`) ?? 0) + 1);
      shared += [...byHead.values()].filter((n) => n > 1).length;
    }
    return { multi, shared, regions: Object.values(s).reduce((n, e) => n + regionsOf(e).length, 0) };
  };
  const totals = { removed: 0, added: 0, recaptioned: 0 };
  for (const name of Object.keys(before)) {
    if (!(name in after)) {
      console.log(`${name.slice(0, 16)}: only in ${oldPath}`);
      continue;
    }
    const b = new Map(regionsOf(before[name]).map((r) => [keyOf(r), r]));
    const a = new Map(regionsOf(after[name]).map((r) => [keyOf(r), r]));
    const removed = [...b.keys()].filter((k) => !a.has(k));
    const added = [...a.keys()].filter((k) => !b.has(k));
    const recaptioned = [...a.keys()].filter((k) => b.has(k) && b.get(k)?.caption !== a.get(k)?.caption);
    if (removed.length + added.length + recaptioned.length === 0) continue;
    console.log(`${name.slice(0, 16)}  -${removed.length} +${added.length} ~${recaptioned.length}`);
    for (const k of added) console.log(`   + ${k} ${short(a.get(k)?.caption ?? null, 80)}`);
    for (const k of removed) console.log(`   - ${k} ${short(b.get(k)?.caption ?? null, 50)}`);
    for (const k of recaptioned)
      console.log(`   ~ ${k} | ${short(b.get(k)?.caption ?? null, 40)} -> ${short(a.get(k)?.caption ?? null, 40)}`);
    totals.removed += removed.length;
    totals.added += added.length;
    totals.recaptioned += recaptioned.length;
  }
  for (const name of Object.keys(after)) if (!(name in before)) console.log(`${name.slice(0, 16)}: only in ${newPath}`);
  const [s0, s1] = [stats(before), stats(after)];
  console.log(
    `\nregions ${s0.regions} -> ${s1.regions}; removed ${totals.removed}, added ${totals.added}, recaptioned ${totals.recaptioned}`,
  );
  console.log(
    `regions carrying two caption labels ${s0.multi} -> ${s1.multi} (captions citing another figure count too)`,
  );
  console.log(`caption labels on two regions of a page ${s0.shared} -> ${s1.shared}`);
}

async function coverage(extra: string[]): Promise<void> {
  await warmUpLocalExtraction();
  const scratch = join(process.env["CITEMINE_DATA_DIR"] ?? "", "figure-regions-images");
  const ratios: number[] = [];
  for (const pdf of samplePdfs(extra)) {
    for (let p = 0; p < docext().getPageCount(pdf); p++) {
      const page = docext().extractPage(pdf, p, PDF_RENDER_ZOOM);
      const [w, h] = [page.width / PDF_RENDER_ZOOM, page.height / PDF_RENDER_ZOOM];
      mkdirSync(scratch, { recursive: true });
      for (const { bbox: b } of docext().extractImages(pdf, p, scratch, "img", 50, 85)) {
        const covered =
          Math.max(0, Math.min(b.x2, w) - Math.max(b.x1, 0)) * Math.max(0, Math.min(b.y2, h) - Math.max(b.y1, 0));
        const ratio = covered / (w * h);
        ratios.push(ratio);
        if (ratio > 0.45)
          console.log(
            `${basename(pdf).slice(0, 12)} p${p + 1} ${ratio.toFixed(3)} [${[b.x1, b.y1, b.x2, b.y2].map(Math.round).join(",")}] page ${Math.round(w)}x${Math.round(h)}`,
          );
      }
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  const edges = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1.01];
  for (let i = 1; i < edges.length; i++) {
    const [lo, hi] = [edges[i - 1] ?? 0, edges[i] ?? 0];
    console.log(`[${lo}, ${hi}) ${ratios.filter((r) => r >= lo && r < hi).length}`);
  }
}

async function layout(pdf: string, pages: number[]): Promise<void> {
  await warmUpLocalExtraction();
  for (const p of pages) {
    const page = docext().extractPage(pdf, p - 1, PDF_RENDER_ZOOM);
    const dets = removeOverlappingDetections(
      await docext().detectLayout(page.rgbBuffer, page.width, page.height, 0.25),
    );
    console.log(`p${p}`);
    for (const d of dets.sort((a, b) => a.box[1] - b.box[1]))
      console.log(
        `  ${d.label.padEnd(16)} ${d.score.toFixed(2)} [${d.box.map((v) => Math.round(v / PDF_RENDER_ZOOM)).join(",")}] order ${d.readOrder ?? "-"}`,
      );
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  await initLogger({ mode: "cli", level: process.env["LOG_LEVEL"] ?? "error" });
  if (command === "compare" && args.length === 2) return compare(args[0] ?? "", args[1] ?? "");
  requireScratchDataDir();
  if (command === "snapshot" && args[0] != null) return snapshot(args[0], args.slice(1));
  if (command === "coverage") return coverage(args);
  if (command === "layout" && args.length >= 2) return layout(args[0] ?? "", args.slice(1).map(Number));
  throw new Error(
    "usage: figure-regions.ts snapshot <out.json> [pdf ...] | compare <old> <new> | coverage [pdf ...] | layout <pdf> <page ...>",
  );
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
