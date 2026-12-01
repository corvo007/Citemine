/**
 * Run the table model (TATR) on onnxruntime-node's execution providers and compare each with the NCNN
 * model docext runs today, box by box (docs/plans/2026-12-01-unified-inference-runtime.md step 2).
 * Tables are the layout model's "table" boxes on each page; docext crops and runs NCNN, the ORT side gets
 * the same crop, resized here (bilinear, as NCNN's from_pixels_resize) and ImageNet-normalized.
 *
 *   node scripts/compare-table-backends.mjs --model tatr.onnx --ep cpu [--ep coreml] [--pages 12] [--out r.json] <pdf> ...
 *
 * Boxes are TATR's rows, columns, headers, projected row headers and spanning cells at probability ≥ 0.5,
 * matched per class by IoU. A table counts as the same structure when it has as many rows and columns.
 */
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import ort from "onnxruntime-node";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const SIZE = 800;
const ZOOM = 2.0;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const CLASSES = ["table", "cols", "rows", "headers", "projectedRowHeaders", "spanningCells"];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string" },
    ep: { type: "string", multiple: true, default: [] },
    pages: { type: "string", default: "12" },
    threads: { type: "string", default: "4" },
    out: { type: "string" },
  },
});
if (positionals.length === 0 || values.ep.length === 0 || values.model == null) {
  console.error(
    "usage: compare-table-backends.mjs --model tatr.onnx --ep cpu [--ep coreml] [--pages N] [--out file] <pdf> ...",
  );
  process.exit(1);
}

const docextDir = join(root, "packages", "docext");
const docext = await import(pathToFileURL(join(docextDir, "dist", "index.js")).href);
await docext.init({ modelDir: join(root, "resources", "models"), forceCpu: true });

function crop(rgb, width, box) {
  const x = Math.max(0, Math.floor(box[0]));
  const y = Math.max(0, Math.floor(box[1]));
  const w = Math.max(1, Math.ceil(box[2]) - x);
  const h = Math.max(1, Math.ceil(box[3]) - y);
  const out = new Uint8Array(w * h * 3);
  for (let r = 0; r < h; r++)
    out.set(rgb.subarray(((y + r) * width + x) * 3, ((y + r) * width + x + w) * 3), r * w * 3);
  return { rgb: out, x, y, w, h };
}

/** RGB HWC uint8 → float32 CHW at SIZE×SIZE, bilinear (half-pixel centres), ImageNet-normalized. */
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
        out[c * SIZE * SIZE + y * SIZE + x] = ((top * (1 - wy) + bottom * wy) / 255 - MEAN[c]) / STD[c];
      }
    }
  }
  return out;
}

/** TATR's decoding in tatr.cpp: softmax, drop "no object" and p < 0.5, cxcywh → page coordinates. */
function decode(logits, boxes, c) {
  const out = Object.fromEntries(CLASSES.map((k) => [k, []]));
  let nonFinite = 0;
  for (let i = 0; i < 125; i++) {
    const l = logits.subarray(i * 7, i * 7 + 7);
    const b = boxes.subarray(i * 4, i * 4 + 4);
    if (![...l, ...b].every(Number.isFinite)) {
      nonFinite++;
      continue;
    }
    const max = Math.max(...l);
    const e = Array.from(l, (v) => Math.exp(v - max));
    const sum = e.reduce((a, v) => a + v, 0);
    let best = 0;
    for (let k = 1; k < 7; k++) if (e[k] > e[best]) best = k;
    if (best === 6 || e[best] / sum < 0.5) continue;
    const cx = b[0] * c.w + c.x;
    const cy = b[1] * c.h + c.y;
    const bw = b[2] * c.w;
    const bh = b[3] * c.h;
    out[CLASSES[best]].push({ x1: cx - bw / 2, y1: cy - bh / 2, x2: cx + bw / 2, y2: cy + bh / 2 });
  }
  return { out, nonFinite };
}

const iou = (a, b) => {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return i / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - i);
};

function compare(ref, cand) {
  let boxes = 0;
  let at90 = 0;
  let at70 = 0;
  let extra = 0;
  for (const k of CLASSES.slice(1)) {
    for (const r of ref[k]) {
      boxes++;
      const best = Math.max(0, ...cand[k].map((c) => iou(r, c)));
      if (best >= 0.9) at90++;
      if (best >= 0.7) at70++;
    }
    extra += cand[k].filter((c) => !ref[k].some((r) => iou(r, c) >= 0.7)).length;
  }
  const sameGrid = ref.rows.length === cand.rows.length && ref.cols.length === cand.cols.length;
  return { boxes, at90, at70, extra, sameGrid };
}

const tables = [];
for (const pdf of positionals) {
  const n = Math.min(docext.getPageCount(pdf), Number(values.pages));
  for (let p = 0; p < n; p++) {
    const page = docext.extractPage(pdf, p, ZOOM);
    const dets = await docext.detectLayout(page.rgbBuffer, page.width, page.height, 0.25);
    for (const det of dets.filter((d) => d.label === "table" && d.score >= 0.5)) {
      const c = crop(page.rgbBuffer, page.width, det.box);
      const ncnnStarted = performance.now();
      const ncnn = await docext.detectTableFromPage(
        page.rgbBuffer,
        page.width,
        page.height,
        c.x,
        c.y,
        c.x + c.w,
        c.y + c.h,
      );
      const ncnnMs = performance.now() - ncnnStarted;
      tables.push({
        label: `${basename(pdf).slice(0, 12)} p${p + 1}`,
        c,
        ncnn,
        ncnnMs,
        data: toTensorData(c.rgb, c.w, c.h),
      });
    }
  }
}
docext.dispose();
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
console.log(
  `onnxruntime-node ${ort.env.versions.common}, ${process.platform}-${process.arch}, ${tables.length} tables`,
);
console.log(`ncnn (docext, CPU): ${Math.round(median(tables.map((t) => t.ncnnMs)))} ms/table`);

const result = {
  ort: ort.env.versions.common,
  platform: `${process.platform}-${process.arch}`,
  tables: tables.length,
  providers: {},
};
result.providers.ncnn = { tableMsMedian: Math.round(median(tables.map((t) => t.ncnnMs))) };
for (const ep of values.ep) {
  try {
    const loadStarted = performance.now();
    const session = await ort.InferenceSession.create(values.model, {
      executionProviders: [ep],
      graphOptimizationLevel: "all",
      intraOpNumThreads: Number(values.threads),
      executionMode: "sequential",
    });
    const loadMs = performance.now() - loadStarted;
    const run = async (t) => {
      const started = performance.now();
      const r = await session.run({ in0: new ort.Tensor("float32", t.data, [1, 3, SIZE, SIZE]) });
      return { ms: performance.now() - started, ...decode(r.out0.data, r.out1.data, t.c) };
    };
    const first = await run(tables[0]);
    const totals = { boxes: 0, at90: 0, at70: 0, extra: 0, sameGrid: 0, nonFinite: first.nonFinite };
    const ms = [];
    const differing = [];
    for (const t of tables) {
      const r = await run(t);
      ms.push(r.ms);
      totals.nonFinite += r.nonFinite;
      const c = compare(t.ncnn, r.out);
      totals.boxes += c.boxes;
      totals.at90 += c.at90;
      totals.at70 += c.at70;
      totals.extra += c.extra;
      if (c.sameGrid) totals.sameGrid++;
      else
        differing.push(
          `${t.label}: ${t.ncnn.rows.length}×${t.ncnn.cols.length} → ${r.out.rows.length}×${r.out.cols.length}`,
        );
    }
    result.providers[ep] = {
      loadMs: Math.round(loadMs),
      firstRunMs: Math.round(first.ms),
      tableMsMedian: Math.round(median(ms)),
      ...totals,
      differing,
    };
    console.log(
      `${ep}: load ${Math.round(loadMs)} ms, first run ${Math.round(first.ms)} ms, ${Math.round(median(ms))} ms/table; ` +
        `same rows × columns ${totals.sameGrid}/${tables.length}; boxes at IoU ≥ 0.9 ${totals.at90}/${totals.boxes} ` +
        `(${totals.at70} at 0.7), ${totals.extra} extra, non-finite ${totals.nonFinite}`,
    );
    for (const line of differing) console.log(`  ${line}`);
  } catch (error) {
    result.providers[ep] = { error: String(error?.message ?? error) };
    console.log(`${ep}: FAILED: ${error?.message ?? error}`);
  }
}
if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2) + "\n");
