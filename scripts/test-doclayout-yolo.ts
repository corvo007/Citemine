/**
 * Quick test: DocLayout-YOLO ONNX inference on real PDF pages.
 * Compares speed and detection counts against Layout Heron baseline.
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { getRenderPool } from "@/Lib/PdfRenderPool";
import { getPageCount } from "@/Lib/PdfTextExtractor";
import { getLayoutSession } from "@/Lib/OnnxSessionManager";
import { detectLayout } from "@/Providers/OCR/LayoutDetector";
import { join } from "node:path";

const YOLO_LABELS: Record<number, string> = {
  0: "title",
  1: "plain_text",
  2: "abandon",
  3: "figure",
  4: "figure_caption",
  5: "table",
  6: "table_caption",
  7: "table_footnote",
  8: "isolate_formula",
  9: "formula_caption",
};

const INPUT_SIZE = 1024;

async function preprocessYolo(pngBuffer: Buffer): Promise<{ tensor: ort.Tensor; origW: number; origH: number }> {
  const meta = await sharp(pngBuffer).metadata();
  const origW = meta.width!;
  const origH = meta.height!;

  const raw = await sharp(pngBuffer).resize(INPUT_SIZE, INPUT_SIZE, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const f32 = new Float32Array(3 * INPUT_SIZE * INPUT_SIZE);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < INPUT_SIZE * INPUT_SIZE; i++) {
      f32[c * INPUT_SIZE * INPUT_SIZE + i] = raw[i * 3 + c]! / 255.0;
    }
  }
  return { tensor: new ort.Tensor("float32", f32, [1, 3, INPUT_SIZE, INPUT_SIZE]), origW, origH };
}

interface Det {
  label: string;
  score: number;
  box: [number, number, number, number];
}

function parseYoloOutput(data: Float32Array, numDets: number, origW: number, origH: number, threshold = 0.25): Det[] {
  const dets: Det[] = [];
  for (let i = 0; i < numDets; i++) {
    const score = data[i * 6 + 4]!;
    if (score < threshold) continue;
    const cls = Math.round(data[i * 6 + 5]!);
    dets.push({
      label: YOLO_LABELS[cls] ?? `class_${cls}`,
      score,
      box: [
        (data[i * 6]! * origW) / INPUT_SIZE,
        (data[i * 6 + 1]! * origH) / INPUT_SIZE,
        (data[i * 6 + 2]! * origW) / INPUT_SIZE,
        (data[i * 6 + 3]! * origH) / INPUT_SIZE,
      ],
    });
  }
  dets.sort((a, b) => a.box[1] - b.box[1]);
  return dets;
}

const TEST_PDFS = [
  { name: "protein_tbl", file: "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", desc: "Protein/bio (16p, table-heavy)" },
  { name: "physics_math", file: "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", desc: "Physics/math (13p, formula-dense)" },
  { name: "chinese_bio", file: "29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf", desc: "Chinese bilingual (7p)" },
  { name: "medical_img", file: "866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf", desc: "Medical imaging (11p)" },
  { name: "review_long", file: "ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf", desc: "Review/survey (26p)" },
];

async function main() {
  console.log("═══ DocLayout-YOLO vs Layout Heron ═══\n");

  // Load both models
  console.log("Loading DocLayout-YOLO...");
  const yoloSession = await ort.InferenceSession.create("models/doclayout_yolo_docstructbench.onnx", {
    executionProviders: ["dml", "cpu"],
    graphOptimizationLevel: "all",
    intraOpNumThreads: 4,
  });
  console.log("Loading Layout Heron...");
  const heronSession = await getLayoutSession();
  console.log("Models loaded.\n");

  const pool = getRenderPool();

  // Warm up both models
  const warmPdf = join(process.cwd(), "data/papers", TEST_PDFS[0]!.file).replace(/\\/g, "/");
  const warmPage = await pool.renderPage(warmPdf, 0);
  const { tensor: warmYolo } = await preprocessYolo(warmPage.pngBuffer);
  await yoloSession.run({ images: warmYolo });
  await detectLayout(heronSession, warmPage.pngBuffer);
  console.log("Warm-up done.\n");

  // Benchmark
  const header = `${"PDF".padEnd(16)} ${"Model".padEnd(14)} ${"ms/p".padStart(6)} ${"Dets".padStart(5)} ${"Types".padEnd(60)}`;
  console.log(header);
  console.log("─".repeat(110));

  for (const pdf of TEST_PDFS) {
    const absPath = join(process.cwd(), "data/papers", pdf.file).replace(/\\/g, "/");
    const pageCount = getPageCount(absPath);
    const maxPages = Math.min(pageCount, 10); // Cap at 10 pages for speed

    // DocLayout-YOLO
    let yoloTotalMs = 0;
    let yoloTotalDets = 0;
    const yoloCounts: Record<string, number> = {};
    for (let p = 0; p < maxPages; p++) {
      const pageData = await pool.renderPage(absPath, p);
      const { tensor, origW, origH } = await preprocessYolo(pageData.pngBuffer);
      const t0 = performance.now();
      const result = await yoloSession.run({ images: tensor });
      yoloTotalMs += performance.now() - t0;
      const output = result["output0"]!.data as Float32Array;
      const dets = parseYoloOutput(output, result["output0"]!.dims[1]!, origW, origH);
      yoloTotalDets += dets.length;
      for (const d of dets) yoloCounts[d.label] = (yoloCounts[d.label] ?? 0) + 1;
    }

    const yoloSummary = Object.entries(yoloCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${v}×${k}`)
      .join(", ");
    console.log(
      `${pdf.name.padEnd(16)} ${"YOLO".padEnd(14)} ${(yoloTotalMs / maxPages).toFixed(0).padStart(6)} ${String(yoloTotalDets).padStart(5)} ${yoloSummary}`,
    );

    // Layout Heron
    let heronTotalMs = 0;
    let heronTotalDets = 0;
    const heronCounts: Record<string, number> = {};
    for (let p = 0; p < maxPages; p++) {
      const pageData = await pool.renderPage(absPath, p);
      const { detections, inferenceMs } = await detectLayout(heronSession, pageData.pngBuffer);
      heronTotalMs += inferenceMs;
      heronTotalDets += detections.length;
      for (const d of detections) heronCounts[d.label] = (heronCounts[d.label] ?? 0) + 1;
    }

    const heronSummary = Object.entries(heronCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${v}×${k}`)
      .join(", ");
    console.log(
      `${"".padEnd(16)} ${"Heron".padEnd(14)} ${(heronTotalMs / maxPages).toFixed(0).padStart(6)} ${String(heronTotalDets).padStart(5)} ${heronSummary}`,
    );
    console.log();
  }

  console.log("Done.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
