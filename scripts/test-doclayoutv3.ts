/**
 * Test PP-DocLayoutV3 ONNX vs Layout Heron.
 * PP-DocLayoutV3: 25 categories + reading order prediction.
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { join } from "node:path";
import { getLayoutSession } from "@/Lib/OnnxSessionManager";
import { detectLayout } from "@/Providers/OCR/LayoutDetector";
import { getRenderPool } from "@/Lib/PdfRenderPool";
import { getPageCount } from "@/Lib/PdfTextExtractor";

// PP-DocLayoutV3 labels (25 categories)
const V3_LABELS: Record<number, string> = {
  0: "paragraph_title",
  1: "image",
  2: "text",
  3: "number",
  4: "abstract",
  5: "content",
  6: "figure title",
  7: "formula",
  8: "table",
  9: "table title",
  10: "reference",
  11: "document title",
  12: "footnote",
  13: "header",
  14: "algorithm",
  15: "footer",
  16: "seal",
  17: "chart title",
  18: "chart",
  19: "formula number",
  20: "catalog",
  21: "page-number",
  22: "header_image",
  23: "footer_image",
  24: "aside_text",
};

const INPUT_SIZE = 800;
const IMAGENET_MEAN = [0.485, 0.456, 0.406];
const IMAGENET_STD = [0.229, 0.224, 0.225];

async function preprocessV3(pngBuffer: Buffer): Promise<{
  imageTensor: ort.Tensor;
  imShapeTensor: ort.Tensor;
  scaleFactorTensor: ort.Tensor;
  origW: number;
  origH: number;
}> {
  const meta = await sharp(pngBuffer).metadata();
  const origW = meta.width!;
  const origH = meta.height!;

  const raw = await sharp(pngBuffer)
    .resize(INPUT_SIZE, INPUT_SIZE, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // ImageNet normalize + HWC → CHW
  const f32 = new Float32Array(3 * INPUT_SIZE * INPUT_SIZE);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < INPUT_SIZE * INPUT_SIZE; i++)
      f32[c * INPUT_SIZE * INPUT_SIZE + i] = (raw[i * 3 + c]! / 255.0 - IMAGENET_MEAN[c]!) / IMAGENET_STD[c]!;

  return {
    imageTensor: new ort.Tensor("float32", f32, [1, 3, INPUT_SIZE, INPUT_SIZE]),
    imShapeTensor: new ort.Tensor("float32", Float32Array.from([INPUT_SIZE, INPUT_SIZE]), [1, 2]),
    scaleFactorTensor: new ort.Tensor("float32", Float32Array.from([INPUT_SIZE / origH, INPUT_SIZE / origW]), [1, 2]),
    origW,
    origH,
  };
}

interface V3Detection {
  label: string;
  labelId: number;
  score: number;
  box: [number, number, number, number]; // x1, y1, x2, y2 in original coords
  readOrder: number;
}

function parseV3Output(
  outputs: ort.InferenceSession.OnnxValueMapType,
  origW: number,
  origH: number,
  threshold = 0.25,
): V3Detection[] {
  // Try to understand the output format
  const outputNames = Object.keys(outputs);
  console.log("  Output shapes:");
  for (const name of outputNames) {
    const t = outputs[name]! as ort.Tensor;
    console.log(`    ${name}: [${t.dims}] ${t.type}`);
  }

  // PaddleDetection RT-DETR output format:
  // Output 0: [N, 6] or [1, 300, 6] — bbox results: [class_id, score, x1, y1, x2, y2]
  // Or could be 3 separate outputs: boxes, scores, labels
  const out0 = outputs[outputNames[0]!]! as ort.Tensor;
  const out0Data = out0.data as Float32Array;

  const dets: V3Detection[] = [];

  if (out0.dims.length === 2) {
    // Shape [N, 6] or [N, 7]: class_id, score, x1, y1, x2, y2[, read_order]
    const N = out0.dims[0]!;
    const cols = out0.dims[1]!;

    for (let i = 0; i < N; i++) {
      const classId = Math.round(out0Data[i * cols]!);
      const score = out0Data[i * cols + 1]!;
      if (score < threshold) continue;

      // Coords are in input space (800x800), scale to original
      const x1 = (out0Data[i * cols + 2]! / INPUT_SIZE) * origW;
      const y1 = (out0Data[i * cols + 3]! / INPUT_SIZE) * origH;
      const x2 = (out0Data[i * cols + 4]! / INPUT_SIZE) * origW;
      const y2 = (out0Data[i * cols + 5]! / INPUT_SIZE) * origH;
      const readOrder = cols >= 7 ? out0Data[i * cols + 6]! : -1;

      dets.push({
        label: V3_LABELS[classId] ?? `class_${classId}`,
        labelId: classId,
        score,
        box: [x1, y1, x2, y2],
        readOrder,
      });
    }
  } else if (out0.dims.length === 3) {
    // Shape [1, 300, 7]: batch=1, 300 queries, 7 values per detection
    const N = out0.dims[1]!;
    const cols = out0.dims[2]!;

    for (let i = 0; i < N; i++) {
      const classId = Math.round(out0Data[i * cols]!);
      const score = out0Data[i * cols + 1]!;
      if (score < threshold) continue;

      const x1 = (out0Data[i * cols + 2]! / INPUT_SIZE) * origW;
      const y1 = (out0Data[i * cols + 3]! / INPUT_SIZE) * origH;
      const x2 = (out0Data[i * cols + 4]! / INPUT_SIZE) * origW;
      const y2 = (out0Data[i * cols + 5]! / INPUT_SIZE) * origH;
      const readOrder = cols >= 7 ? out0Data[i * cols + 6]! : -1;

      dets.push({
        label: V3_LABELS[classId] ?? `class_${classId}`,
        labelId: classId,
        score,
        box: [x1, y1, x2, y2],
        readOrder,
      });
    }
  }

  // Sort by reading order if available, otherwise by Y
  if (dets.some((d) => d.readOrder >= 0)) {
    dets.sort((a, b) => a.readOrder - b.readOrder);
  } else {
    dets.sort((a, b) => a.box[1] - b.box[1]);
  }

  return dets;
}

const TEST_PDFS = [
  { name: "protein_tbl", file: "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", desc: "table-heavy" },
  { name: "chinese_bio", file: "29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf", desc: "dual-column Chinese" },
  { name: "physics_math", file: "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", desc: "formula-dense" },
];

async function main() {
  console.log("═══ PP-DocLayoutV3 vs Layout Heron ═══\n");

  // Load PP-DocLayoutV3
  console.log("Loading PP-DocLayoutV3...");
  const v3Session = await ort.InferenceSession.create("models/pp_doclayoutv3.onnx", {
    executionProviders: ["dml", "cpu"],
    graphOptimizationLevel: "all",
    intraOpNumThreads: 4,
  });

  // Load Layout Heron
  console.log("Loading Layout Heron...");
  const heronSession = await getLayoutSession();
  console.log("Models loaded.\n");

  const pool = getRenderPool();

  for (const pdf of TEST_PDFS) {
    const absPath = join(process.cwd(), "data/papers", pdf.file).replace(/\\/g, "/");
    const pageCount = getPageCount(absPath);
    console.log(`\n═══ ${pdf.name}: ${pdf.desc} (${pageCount}p) ═══`);

    // Test pages 0 and 1
    for (const p of [0, 1]) {
      if (p >= pageCount) continue;
      const pageData = await pool.renderPage(absPath, p);

      // ── PP-DocLayoutV3 ──
      console.log(`\n── Page ${p}: PP-DocLayoutV3 ──`);
      const { imageTensor, imShapeTensor, scaleFactorTensor, origW, origH } =
        await preprocessV3(pageData.pngBuffer);

      const v3T0 = performance.now();
      const v3Result = await v3Session.run({
        image: imageTensor,
        im_shape: imShapeTensor,
        scale_factor: scaleFactorTensor,
      });
      const v3Ms = performance.now() - v3T0;

      const v3Dets = parseV3Output(v3Result, origW, origH);
      const v3Counts: Record<string, number> = {};
      for (const d of v3Dets) v3Counts[d.label] = (v3Counts[d.label] ?? 0) + 1;
      const v3Summary = Object.entries(v3Counts)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${v}×${k}`)
        .join(", ");
      console.log(`  ${v3Ms.toFixed(0)}ms | ${v3Dets.length} dets | ${v3Summary}`);

      // Show reading order if available
      if (v3Dets.some((d) => d.readOrder >= 0)) {
        console.log("  Reading order:");
        for (const d of v3Dets.slice(0, 8)) {
          console.log(`    [${d.readOrder.toFixed(0)}] ${d.label} (${d.score.toFixed(2)}) y=${d.box[1].toFixed(0)}`);
        }
      }

      // ── Layout Heron ──
      console.log(`── Page ${p}: Layout Heron ──`);
      const heronT0 = performance.now();
      const { detections: heronDets, inferenceMs: heronMs } = await detectLayout(
        heronSession,
        pageData.pngBuffer,
      );
      const heronCounts: Record<string, number> = {};
      for (const d of heronDets) heronCounts[d.label] = (heronCounts[d.label] ?? 0) + 1;
      const heronSummary = Object.entries(heronCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${v}×${k}`)
        .join(", ");
      console.log(`  ${heronMs.toFixed(0)}ms | ${heronDets.length} dets | ${heronSummary}`);
    }
  }

  console.log("\nDone.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
