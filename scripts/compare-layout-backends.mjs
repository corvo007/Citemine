/**
 * Run the layout model (PP-DocLayoutV3) on onnxruntime-node's execution providers and compare each with
 * its CPU provider box by box (docs/plans/2026-12-01-unified-inference-runtime.md §4). Pages are rendered
 * by docext's MuPDF; docext's own ONNX Runtime is never loaded, so the process holds one runtime only.
 *
 *   node scripts/compare-layout-backends.mjs --ep dml [--ep webgpu] [--pages 8] [--verbose] [--out r.json] <pdf> ...
 *
 * Every provider gets the same input, resized here (bilinear, as docext does) rather than by docext, so
 * a difference is the provider's alone. Boxes are matched to the CPU's high-confidence boxes (score ≥ 0.5)
 * of the same label by IoU. --verbose prints ORT's node placement log for each provider.
 */
import { createRequire } from "node:module";
import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import ort from "onnxruntime-node";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const require = createRequire(import.meta.url);
const MODEL = join(root, "resources", "models", "pp_doclayoutv3.onnx");
const SIZE = 800;
const ZOOM = 2.0;
const THRESHOLD = 0.25;
const HIGH = 0.5;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    ep: { type: "string", multiple: true, default: [] },
    pages: { type: "string", default: "8" },
    verbose: { type: "boolean", default: false },
    out: { type: "string" },
  },
});
if (positionals.length === 0 || values.ep.length === 0) {
  console.error(
    "usage: compare-layout-backends.mjs --ep dml [--ep webgpu] [--pages N] [--verbose] [--out file] <pdf> ...",
  );
  process.exit(1);
}
if (!existsSync(MODEL)) throw new Error(`${MODEL} missing: run git lfs pull`);

function loadDocext() {
  const local = join(root, "packages", "docext", "native", "build", "Release", "docext.node");
  return require(existsSync(local) ? local : `@citemine/docext-${process.platform}-${process.arch}`);
}

/** RGB HWC uint8 → float32 CHW at SIZE×SIZE, bilinear with half-pixel centres, scaled to [0, 1]. */
function toTensorData(rgb, width, height) {
  const out = new Float32Array(3 * SIZE * SIZE);
  const sx = width / SIZE;
  const sy = height / SIZE;
  for (let y = 0; y < SIZE; y++) {
    const fy = Math.min(Math.max((y + 0.5) * sy - 0.5, 0), height - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, height - 1);
    const wy = fy - y0;
    for (let x = 0; x < SIZE; x++) {
      const fx = Math.min(Math.max((x + 0.5) * sx - 0.5, 0), width - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, width - 1);
      const wx = fx - x0;
      for (let c = 0; c < 3; c++) {
        const p = (yy, xx) => rgb[(yy * width + xx) * 3 + c];
        const top = p(y0, x0) * (1 - wx) + p(y0, x1) * wx;
        const bottom = p(y1, x0) * (1 - wx) + p(y1, x1) * wx;
        out[c * SIZE * SIZE + y * SIZE + x] = (top * (1 - wy) + bottom * wy) / 255;
      }
    }
  }
  return out;
}

function feeds(page) {
  return {
    im_shape: new ort.Tensor("float32", Float32Array.from([SIZE, SIZE]), [1, 2]),
    image: new ort.Tensor("float32", page.data, [1, 3, SIZE, SIZE]),
    scale_factor: new ort.Tensor("float32", Float32Array.from([SIZE / page.height, SIZE / page.width]), [1, 2]),
  };
}

async function detect(session, page) {
  const started = performance.now();
  const out = await session.run(feeds(page));
  const ms = performance.now() - started;
  const rows = out.fetch_name_0.data;
  const count = Number(out.fetch_name_1.data[0]);
  const boxes = [];
  let nonFinite = 0;
  for (let i = 0; i < count; i++) {
    const r = rows.subarray(i * 7, i * 7 + 7);
    if (!Array.from(r).every(Number.isFinite)) {
      nonFinite++;
      continue;
    }
    if (r[1] >= THRESHOLD) boxes.push({ label: r[0], score: r[1], box: [r[2], r[3], r[4], r[5]] });
  }
  return { ms, boxes, nonFinite };
}

function iou(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter);
}

function compare(reference, candidate) {
  const high = reference.filter((d) => d.score >= HIGH);
  let at90 = 0;
  let at70 = 0;
  let maxScoreDiff = 0;
  for (const d of high) {
    let best = null;
    let bestIou = 0;
    for (const c of candidate) {
      if (c.label !== d.label) continue;
      const v = iou(d.box, c.box);
      if (v > bestIou) [best, bestIou] = [c, v];
    }
    if (bestIou >= 0.9) at90++;
    if (bestIou >= 0.7) at70++;
    if (best) maxScoreDiff = Math.max(maxScoreDiff, Math.abs(best.score - d.score));
  }
  const unmatched = candidate.filter(
    (c) => c.score >= HIGH && !reference.some((d) => d.label === c.label && iou(d.box, c.box) >= 0.7),
  ).length;
  return { high: high.length, at90, at70, unmatched, maxScoreDiff };
}

async function createSession(ep) {
  const started = performance.now();
  const session = await ort.InferenceSession.create(MODEL, {
    executionProviders: [ep],
    graphOptimizationLevel: "all",
    intraOpNumThreads: 4,
    // DirectML runs neither memory patterns nor parallel execution.
    enableMemPattern: ep !== "dml",
    executionMode: "sequential",
    freeDimensionOverrides: { "DynamicDimension.0": 1, "DynamicDimension.1": 1, "DynamicDimension.2": 1 },
    logSeverityLevel: values.verbose && ep !== "cpu" ? 0 : 2,
  });
  return { session, loadMs: performance.now() - started };
}

const docext = loadDocext();
const pages = [];
for (const pdf of positionals) {
  const n = Math.min(docext.getPageCount(pdf), Number(values.pages));
  for (let p = 0; p < n; p++) {
    const page = docext.extractPage(pdf, p, ZOOM);
    pages.push({
      pdf: basename(pdf),
      page: p + 1,
      width: page.width,
      height: page.height,
      data: toTensorData(page.rgbBuffer, page.width, page.height),
    });
  }
}
console.log(`onnxruntime-node ${ort.env.versions.common}, ${process.platform}-${process.arch}, ${pages.length} pages`);

const result = {
  ort: ort.env.versions.common,
  platform: `${process.platform}-${process.arch}`,
  pages: pages.length,
  providers: {},
};
const cpu = await createSession("cpu");
await detect(cpu.session, pages[0]);
const reference = [];
const cpuMs = [];
for (const page of pages) {
  const r = await detect(cpu.session, page);
  reference.push(r.boxes);
  cpuMs.push(r.ms);
}
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
result.providers.cpu = { loadMs: Math.round(cpu.loadMs), pageMsMedian: Math.round(median(cpuMs)) };
console.log(`cpu: load ${Math.round(cpu.loadMs)} ms, ${Math.round(median(cpuMs))} ms/page`);

for (const ep of values.ep) {
  try {
    const { session, loadMs } = await createSession(ep);
    const warm = await detect(session, pages[0]);
    const totals = { high: 0, at90: 0, at70: 0, unmatched: 0, maxScoreDiff: 0, nonFinite: warm.nonFinite };
    const ms = [];
    const worst = [];
    for (const [i, page] of pages.entries()) {
      const r = await detect(session, page);
      ms.push(r.ms);
      totals.nonFinite += r.nonFinite;
      const c = compare(reference[i], r.boxes);
      totals.high += c.high;
      totals.at90 += c.at90;
      totals.at70 += c.at70;
      totals.unmatched += c.unmatched;
      totals.maxScoreDiff = Math.max(totals.maxScoreDiff, c.maxScoreDiff);
      if (c.at90 < c.high || c.unmatched > 0)
        worst.push(`${page.pdf} p${page.page}: ${c.at90}/${c.high} @0.9, +${c.unmatched}`);
    }
    result.providers[ep] = {
      loadMs: Math.round(loadMs),
      firstRunMs: Math.round(warm.ms),
      pageMsMedian: Math.round(median(ms)),
      ...totals,
      maxScoreDiff: Number(totals.maxScoreDiff.toFixed(4)),
      differingPages: worst,
    };
    console.log(
      `${ep}: load ${Math.round(loadMs)} ms, first run ${Math.round(warm.ms)} ms, ${Math.round(median(ms))} ms/page; ` +
        `${totals.at90}/${totals.high} high-confidence boxes at IoU ≥ 0.9 (${totals.at70} at 0.7), ` +
        `${totals.unmatched} extra, max score diff ${totals.maxScoreDiff.toFixed(4)}, non-finite rows ${totals.nonFinite}`,
    );
    for (const line of worst) console.log(`  ${line}`);
  } catch (error) {
    result.providers[ep] = { error: String(error?.message ?? error) };
    console.log(`${ep}: FAILED: ${error?.message ?? error}`);
  }
}

if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2) + "\n");
