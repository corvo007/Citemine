/**
 * Run the layout model (PP-DocLayoutV3) and the table model (TATR) on each ONNX Runtime execution provider
 * and compare it with the CPU provider box by box (docs/plans/2026-12-01-unified-inference-runtime.md §4).
 * Sessions are docext's (createSession / runSession), so this is the runtime the app ships; pages come
 * from docext's MuPDF. Every provider gets the same input, built here as docext builds it.
 *
 *   node scripts/compare-backends.mjs --ep dml [--ep webgpu] [--pages 8] [--out r.json] <pdf> ...
 *
 * Layout: high-confidence boxes (score ≥ 0.5) matched by label and IoU. Tables: the CPU run's layout
 * "table" boxes; rows, columns, headers, projected row headers and spanning cells (p ≥ 0.5) matched per
 * class, and a table counts as the same structure when it has as many rows and columns.
 */
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const MODELS = join(root, "resources", "models");
const SIZE = 800;
const ZOOM = 2.0;
const LAYOUT_THRESHOLD = 0.25;
const HIGH = 0.5;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const TABLE_CLASSES = ["table", "cols", "rows", "headers", "projectedRowHeaders", "spanningCells"];
const BATCH_OF_ONE = { "DynamicDimension.0": 1, "DynamicDimension.1": 1, "DynamicDimension.2": 1 };

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    ep: { type: "string", multiple: true, default: [] },
    pages: { type: "string", default: "8" },
    out: { type: "string" },
  },
});
if (positionals.length === 0 || values.ep.length === 0) {
  console.error("usage: compare-backends.mjs --ep dml [--ep webgpu] [--pages N] [--out file] <pdf> ...");
  process.exit(1);
}

const docext = await import(pathToFileURL(join(root, "packages", "docext", "dist", "index.js")).href);
await docext.init({ modelDir: MODELS, forceCpu: true });

/** Bilinear resize (half-pixel centres, NCNN's 11-bit fixed point, as docext's model_input.cpp). */
function resize(rgb, sw, sh, dw, dh) {
  const axis = (src, dst) => {
    const scale = src / dst;
    const index = new Int32Array(dst);
    const w = new Int16Array(dst * 2);
    for (let d = 0; d < dst; d++) {
      let f = Math.fround((d + 0.5) * scale - 0.5);
      let s = Math.floor(f);
      f = Math.fround(f - s);
      if (s < 0) [s, f] = [0, 0];
      if (s >= src - 1) [s, f] = [src - 2, 1];
      index[d] = s;
      const round = (x) => Math.trunc(x + (x >= 0 ? 0.5 : -0.5));
      w[d * 2] = round(Math.fround((1 - f) * 2048));
      w[d * 2 + 1] = round(Math.fround(f * 2048));
    }
    return [index, w];
  };
  const [xs, alpha] = axis(sw, dw);
  const [ys, beta] = axis(sh, dh);
  const out = new Uint8Array(dw * dh * 3);
  const row = (sy) => {
    const r = new Int16Array(dw * 3);
    for (let dx = 0; dx < dw; dx++) {
      const p = (sy * sw + xs[dx]) * 3;
      for (let c = 0; c < 3; c++)
        r[dx * 3 + c] = (rgb[p + c] * alpha[dx * 2] + rgb[p + c + 3] * alpha[dx * 2 + 1]) >> 4;
    }
    return r;
  };
  const short = (x) => (x << 16) >> 16;
  for (let dy = 0; dy < dh; dy++) {
    const r0 = row(ys[dy]);
    const r1 = row(ys[dy] + 1);
    for (let i = 0; i < dw * 3; i++)
      out[dy * dw * 3 + i] = (short((beta[dy * 2] * r0[i]) >> 16) + short((beta[dy * 2 + 1] * r1[i]) >> 16) + 2) >> 2;
  }
  return out;
}

function chw(rgb, width, height, scale, bias) {
  const r = resize(rgb, width, height, SIZE, SIZE);
  const plane = SIZE * SIZE;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) out[c * plane + i] = r[i * 3 + c] * scale[c] + bias[c];
  return out;
}

const f32 = (data, dims) => ({ type: "float32", data, dims });

function layoutFeeds(page) {
  return {
    im_shape: f32(Float32Array.from([SIZE, SIZE]), [1, 2]),
    image: f32(page.image, [1, 3, SIZE, SIZE]),
    scale_factor: f32(Float32Array.from([SIZE / page.height, SIZE / page.width]), [1, 2]),
  };
}

function decodeLayout(out) {
  const rows = out.fetch_name_0.data;
  const count = Number(out.fetch_name_1.data[0]);
  const boxes = [];
  let nonFinite = 0;
  for (let i = 0; i < count; i++) {
    const r = rows.subarray(i * 7, i * 7 + 7);
    if (!Array.from(r).every(Number.isFinite)) nonFinite++;
    else if (r[1] >= LAYOUT_THRESHOLD) boxes.push({ label: r[0], score: r[1], box: [r[2], r[3], r[4], r[5]] });
  }
  return { boxes, nonFinite };
}

/** TATR decoding as tatr.cpp: softmax, drop "no object" and p < 0.5, cxcywh → page coordinates. */
function decodeTable(out, c) {
  const logits = out.out0.data;
  const boxes = out.out1.data;
  const result = Object.fromEntries(TABLE_CLASSES.map((k) => [k, []]));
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
    const [cx, cy, bw, bh] = [b[0] * c.w + c.x, b[1] * c.h + c.y, b[2] * c.w, b[3] * c.h];
    result[TABLE_CLASSES[best]].push([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2]);
  }
  return { result, nonFinite };
}

function iou(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter);
}

function compareLayout(ref, cand) {
  const high = ref.filter((d) => d.score >= HIGH);
  let at90 = 0;
  for (const d of high)
    if (Math.max(0, ...cand.filter((c) => c.label === d.label).map((c) => iou(d.box, c.box))) >= 0.9) at90++;
  const extra = cand.filter(
    (c) => c.score >= HIGH && !ref.some((d) => d.label === c.label && iou(d.box, c.box) >= 0.7),
  ).length;
  return { high: high.length, at90, extra };
}

function compareTable(ref, cand) {
  let boxes = 0;
  let at90 = 0;
  let extra = 0;
  for (const k of TABLE_CLASSES.slice(1)) {
    for (const r of ref[k]) {
      boxes++;
      if (Math.max(0, ...cand[k].map((c) => iou(r, c))) >= 0.9) at90++;
    }
    extra += cand[k].filter((c) => !ref[k].some((r) => iou(r, c) >= 0.7)).length;
  }
  return { boxes, at90, extra, sameGrid: ref.rows.length === cand.rows.length && ref.cols.length === cand.cols.length };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function timed(session, feeds, outputs) {
  const started = performance.now();
  const out = await docext.runSession(session.id, feeds, outputs);
  return { out, ms: performance.now() - started };
}

/** Both models on one provider: per-page layout results and per-table structures, with timings. */
async function runProvider(ep, pages, tables) {
  const loadStarted = performance.now();
  const layout = docext.createSession(join(MODELS, "pp_doclayoutv3.onnx"), {
    provider: ep,
    threads: 4,
    freeDimensions: BATCH_OF_ONE,
  });
  const table = docext.createSession(join(MODELS, "tatr_structure.onnx"), { provider: ep, threads: 4 });
  const loadMs = performance.now() - loadStarted;
  const firstLayout = await timed(layout, layoutFeeds(pages[0]), ["fetch_name_0", "fetch_name_1"]);
  const layoutRuns = [];
  for (const page of pages) layoutRuns.push(await timed(layout, layoutFeeds(page), ["fetch_name_0", "fetch_name_1"]));
  const tableRuns = [];
  if (tables.length > 0) await timed(table, { in0: f32(tables[0].image, [1, 3, SIZE, SIZE]) }, ["out0", "out1"]);
  for (const t of tables)
    tableRuns.push(await timed(table, { in0: f32(t.image, [1, 3, SIZE, SIZE]) }, ["out0", "out1"]));
  docext.releaseSession(layout.id);
  docext.releaseSession(table.id);
  return {
    loadMs,
    firstLayoutMs: firstLayout.ms,
    layout: layoutRuns.map((r) => ({ ms: r.ms, ...decodeLayout(r.out) })),
    tables: tableRuns.map((r, i) => ({ ms: r.ms, ...decodeTable(r.out, tables[i].crop) })),
  };
}

const pages = [];
for (const pdf of positionals) {
  const n = Math.min(docext.getPageCount(pdf), Number(values.pages));
  for (let p = 0; p < n; p++) {
    const page = docext.extractPage(pdf, p, ZOOM);
    pages.push({
      label: `${basename(pdf).slice(0, 12)} p${p + 1}`,
      rgb: page.rgbBuffer,
      width: page.width,
      height: page.height,
      image: chw(page.rgbBuffer, page.width, page.height, [1 / 255, 1 / 255, 1 / 255], [0, 0, 0]),
    });
  }
}
const info = docext.getSystemInfo();
console.log(`ONNX Runtime ${info.ortVersion}, ${process.platform}-${process.arch}, ${pages.length} pages`);
for (const gpu of info.gpus) console.log(`  ${gpu.type}: ${gpu.name} (${gpu.vendor} 0x${gpu.vendorId.toString(16)})`);

// The CPU run picks the tables every provider is then given.
const cpuLayoutOnly = await runProvider("cpu", pages, []);
const tables = [];
cpuLayoutOnly.layout.forEach((run, i) => {
  const page = pages[i];
  for (const d of run.boxes.filter((b) => PPV3_TABLE(b) && b.score >= HIGH)) {
    const x = Math.max(0, Math.floor(d.box[0]));
    const y = Math.max(0, Math.floor(d.box[1]));
    const w = Math.min(page.width, Math.ceil(d.box[2])) - x;
    const h = Math.min(page.height, Math.ceil(d.box[3])) - y;
    if (w < 2 || h < 2) continue;
    const crop = new Uint8Array(w * h * 3);
    for (let r = 0; r < h; r++)
      crop.set(page.rgb.subarray(((y + r) * page.width + x) * 3, ((y + r) * page.width + x + w) * 3), r * w * 3);
    tables.push({
      label: page.label,
      crop: { x, y, w, h },
      image: chw(
        crop,
        w,
        h,
        STD.map((s) => 1 / (s * 255)),
        MEAN.map((m, c) => -m / STD[c]),
      ),
    });
  }
});
function PPV3_TABLE(box) {
  return box.label === 21; // "table" in PPV3_LABELS (layout.cpp)
}

const reference = await runProvider("cpu", pages, tables);
const result = {
  ort: info.ortVersion,
  platform: `${process.platform}-${process.arch}`,
  gpus: info.gpus,
  pages: pages.length,
  tables: tables.length,
  providers: {},
};
result.providers.cpu = {
  loadMs: Math.round(reference.loadMs),
  layoutMsMedian: Math.round(median(reference.layout.map((r) => r.ms))),
  tableMsMedian: tables.length ? Math.round(median(reference.tables.map((r) => r.ms))) : null,
};
console.log(
  `cpu: ${result.providers.cpu.layoutMsMedian} ms/page, ${result.providers.cpu.tableMsMedian} ms/table, ${tables.length} tables`,
);

for (const ep of values.ep) {
  try {
    const run = await runProvider(ep, pages, tables);
    const layout = { high: 0, at90: 0, extra: 0, nonFinite: 0 };
    const differingPages = [];
    run.layout.forEach((r, i) => {
      const c = compareLayout(reference.layout[i].boxes, r.boxes);
      layout.high += c.high;
      layout.at90 += c.at90;
      layout.extra += c.extra;
      layout.nonFinite += r.nonFinite;
      if (c.at90 < c.high || c.extra > 0)
        differingPages.push(`${pages[i].label}: ${c.at90}/${c.high} @0.9, +${c.extra}`);
    });
    const table = { boxes: 0, at90: 0, extra: 0, sameGrid: 0, nonFinite: 0 };
    const differingTables = [];
    run.tables.forEach((r, i) => {
      const ref = reference.tables[i].result;
      const c = compareTable(ref, r.result);
      table.boxes += c.boxes;
      table.at90 += c.at90;
      table.extra += c.extra;
      table.nonFinite += r.nonFinite;
      if (c.sameGrid) table.sameGrid++;
      else
        differingTables.push(
          `${tables[i].label}: ${ref.rows.length}×${ref.cols.length} → ${r.result.rows.length}×${r.result.cols.length}`,
        );
    });
    result.providers[ep] = {
      loadMs: Math.round(run.loadMs),
      firstLayoutMs: Math.round(run.firstLayoutMs),
      layoutMsMedian: Math.round(median(run.layout.map((r) => r.ms))),
      tableMsMedian: tables.length ? Math.round(median(run.tables.map((r) => r.ms))) : null,
      layout,
      table,
      differingPages,
      differingTables,
    };
    console.log(
      `${ep}: load ${Math.round(run.loadMs)} ms; layout ${result.providers[ep].layoutMsMedian} ms/page, ` +
        `${layout.at90}/${layout.high} boxes at IoU ≥ 0.9, ${layout.extra} extra, non-finite ${layout.nonFinite}; ` +
        `tables ${result.providers[ep].tableMsMedian} ms/table, same rows × columns ${table.sameGrid}/${tables.length}, ` +
        `${table.at90}/${table.boxes} boxes at IoU ≥ 0.9, ${table.extra} extra, non-finite ${table.nonFinite}`,
    );
    for (const line of [...differingPages, ...differingTables]) console.log(`  ${line}`);
  } catch (error) {
    result.providers[ep] = { error: String(error?.message ?? error) };
    console.log(`${ep}: FAILED: ${error?.message ?? error}`);
  }
}
docext.dispose();
if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2) + "\n");
