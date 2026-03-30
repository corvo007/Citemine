/**
 * Exp 3: PP-OCRv5 Mobile ONNX — local text detection + recognition.
 *
 * Tests on both born-digital (control) and scanned PDFs.
 * PP-OCRv5 mobile: det 4.7MB + rec 16MB, ~60ms CPU.
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getRenderPool } from "@/Lib/PdfRenderPool";
import { getPageCount } from "@/Lib/PdfTextExtractor";

// ── Model paths ──

const MODELS_DIR = join(process.cwd(), "models", "ppocr");
const DET_MODEL = join(MODELS_DIR, "ch_PP-OCRv5_mobile_det.onnx");
const REC_MODEL = join(MODELS_DIR, "ch_PP-OCRv5_rec_mobile.onnx");
const DICT_FILE = join(MODELS_DIR, "ppocrv5_dict.txt");

// ── Detection preprocessing ──
// PP-OCRv5 det: resize longest side to 960, pad to multiple of 32, normalize

const DET_LIMIT = 960;

async function preprocessDet(pngBuffer: Buffer): Promise<{
  tensor: ort.Tensor;
  origW: number;
  origH: number;
  resizedW: number;
  resizedH: number;
}> {
  const meta = await sharp(pngBuffer).metadata();
  const origW = meta.width!;
  const origH = meta.height!;

  // Resize: longest side → DET_LIMIT, keep aspect ratio
  const ratio = Math.min(DET_LIMIT / origW, DET_LIMIT / origH, 1.0);
  let newW = Math.round(origW * ratio);
  let newH = Math.round(origH * ratio);
  // Pad to multiple of 32
  newW = Math.ceil(newW / 32) * 32;
  newH = Math.ceil(newH / 32) * 32;

  const resized = await sharp(pngBuffer)
    .resize(newW, newH, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Normalize: (pixel/255 - mean) / std, ImageNet
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const f32 = new Float32Array(3 * newH * newW);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < newH * newW; i++) {
      f32[c * newH * newW + i] = (resized[i * 3 + c]! / 255.0 - mean[c]!) / std[c]!;
    }
  }

  return {
    tensor: new ort.Tensor("float32", f32, [1, 3, newH, newW]),
    origW,
    origH,
    resizedW: newW,
    resizedH: newH,
  };
}

// ── Detection post-processing (DB text detection) ──
// Output is a probability map — threshold + find contours → text boxes

interface TextBox {
  points: Array<[number, number]>; // 4 corner points
  score: number;
}

function postprocessDet(
  probMap: Float32Array,
  mapH: number,
  mapW: number,
  origW: number,
  origH: number,
  threshold = 0.3,
  minArea = 100,
): TextBox[] {
  // Binary threshold
  const binary = new Uint8Array(mapH * mapW);
  for (let i = 0; i < mapH * mapW; i++) {
    binary[i] = probMap[i]! > threshold ? 1 : 0;
  }

  // Simple connected components (4-connected flood fill)
  const labels = new Int32Array(mapH * mapW);
  let nextLabel = 1;
  const boxes: TextBox[] = [];

  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const idx = y * mapW + x;
      if (binary[idx] === 0 || labels[idx] !== 0) continue;

      // Flood fill to find connected component
      const queue: Array<[number, number]> = [[x, y]];
      labels[idx] = nextLabel;
      let minX = x,
        maxX = x,
        minY = y,
        maxY = y;
      let area = 0;
      let scoreSum = 0;

      while (queue.length > 0) {
        const [cx, cy] = queue.pop()!;
        area++;
        scoreSum += probMap[cy * mapW + cx]!;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (const [nx, ny] of [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ] as Array<[number, number]>) {
          if (nx >= 0 && nx < mapW && ny >= 0 && ny < mapH) {
            const nIdx = ny * mapW + nx;
            if (binary[nIdx] === 1 && labels[nIdx] === 0) {
              labels[nIdx] = nextLabel;
              queue.push([nx, ny]);
            }
          }
        }
      }

      nextLabel++;
      if (area < minArea / ((mapW / origW) * (mapH / origH))) continue;

      // Scale back to original coordinates
      const scaleX = origW / mapW;
      const scaleY = origH / mapH;
      boxes.push({
        points: [
          [minX * scaleX, minY * scaleY],
          [maxX * scaleX, minY * scaleY],
          [maxX * scaleX, maxY * scaleY],
          [minX * scaleX, maxY * scaleY],
        ],
        score: scoreSum / area,
      });
    }
  }

  // Sort top-to-bottom, left-to-right
  boxes.sort((a, b) => {
    const dy = a.points[0]![1] - b.points[0]![1];
    if (Math.abs(dy) > 10) return dy;
    return a.points[0]![0] - b.points[0]![0];
  });

  return boxes;
}

// ── Recognition preprocessing ──
// PP-OCRv5 rec: resize height to 48, variable width, normalize

const REC_HEIGHT = 48;

async function preprocessRec(
  pngBuffer: Buffer,
  box: TextBox,
): Promise<ort.Tensor> {
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width!;
  const imgH = meta.height!;

  // Crop the text region (use bounding rectangle of the 4 points)
  const xs = box.points.map((p) => p[0]);
  const ys = box.points.map((p) => p[1]);
  const left = Math.max(0, Math.min(Math.floor(Math.min(...xs)), imgW - 1));
  const top = Math.max(0, Math.min(Math.floor(Math.min(...ys)), imgH - 1));
  const right = Math.max(left + 1, Math.min(Math.ceil(Math.max(...xs)), imgW));
  const bottom = Math.max(top + 1, Math.min(Math.ceil(Math.max(...ys)), imgH));
  const cropW = right - left;
  const cropH = bottom - top;

  // Resize to height=48, keep aspect ratio
  const ratio = REC_HEIGHT / cropH;
  const newW = Math.max(1, Math.round(cropW * ratio));
  // Pad width to multiple of 4 (for efficiency)
  const paddedW = Math.max(newW, 320); // minimum width 320 for mobile model

  const cropped = await sharp(pngBuffer)
    .extract({ left, top, width: cropW, height: cropH })
    .resize(paddedW, REC_HEIGHT, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Normalize
  const mean = [0.5, 0.5, 0.5];
  const std = [0.5, 0.5, 0.5];
  const f32 = new Float32Array(3 * REC_HEIGHT * paddedW);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < REC_HEIGHT * paddedW; i++) {
      f32[c * REC_HEIGHT * paddedW + i] = (cropped[i * 3 + c]! / 255.0 - mean[c]!) / std[c]!;
    }
  }

  return new ort.Tensor("float32", f32, [1, 3, REC_HEIGHT, paddedW]);
}

// ── Recognition post-processing (CTC decode) ──

function ctcDecode(logits: Float32Array, seqLen: number, vocabSize: number, dict: string[]): string {
  // Greedy CTC: argmax per timestep, remove blanks and repeats
  let prevIdx = 0; // 0 = blank
  const chars: string[] = [];

  for (let t = 0; t < seqLen; t++) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let v = 0; v < vocabSize; v++) {
      const val = logits[t * vocabSize + v]!;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = v;
      }
    }
    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      // Index 0 = blank, indices 1..N map to dict[0..N-1]
      const charIdx = bestIdx - 1;
      if (charIdx >= 0 && charIdx < dict.length) {
        chars.push(dict[charIdx]!);
      }
    }
    prevIdx = bestIdx;
  }

  return chars.join("");
}

// ── Main ──

async function main() {
  console.log("═══ PP-OCRv5 Mobile Local OCR ═══\n");

  // Load dictionary
  const dict = readFileSync(DICT_FILE, "utf-8")
    .split("\n")
    .filter((l) => l.length > 0);
  console.log(`Dictionary: ${dict.length} characters`);

  // Load models
  console.log("Loading detection model...");
  const detSession = await ort.InferenceSession.create(DET_MODEL, {
    executionProviders: ["dml", "cpu"],
    graphOptimizationLevel: "all",
  });
  console.log(`  Inputs: ${detSession.inputNames}, Outputs: ${detSession.outputNames}`);

  console.log("Loading recognition model...");
  const recSession = await ort.InferenceSession.create(REC_MODEL, {
    executionProviders: ["cpu"], // rec model is small, CPU fine
    graphOptimizationLevel: "all",
  });
  console.log(`  Inputs: ${recSession.inputNames}, Outputs: ${recSession.outputNames}`);

  // Test on a born-digital PDF page first (control)
  const pool = getRenderPool();
  const testPdf = join(
    process.cwd(),
    "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
  ).replace(/\\/g, "/");
  const pageCount = getPageCount(testPdf);

  console.log(`\nTest PDF: protein_tbl (${pageCount}p)\n`);

  // Test on page 1 (title page) and page 10 (table page)
  for (const pageIdx of [0, 9]) {
    if (pageIdx >= pageCount) continue;
    console.log(`── Page ${pageIdx} ──`);

    const pageData = await pool.renderPage(testPdf, pageIdx);
    const pngBuf = pageData.pngBuffer;

    // Detection
    const detT0 = performance.now();
    const { tensor, origW, origH, resizedW, resizedH } = await preprocessDet(pngBuf);
    const detResult = await detSession.run({ [detSession.inputNames[0]!]: tensor });
    const detMs = performance.now() - detT0;

    // Get output probability map
    const detOutput = detResult[detSession.outputNames[0]!]!;
    console.log(`  Det: ${detMs.toFixed(0)}ms | output shape: [${detOutput.dims}]`);

    const probMap = detOutput.data as Float32Array;
    // The prob map might be [1, 1, H, W] — squeeze batch and channel dims
    const mapH = detOutput.dims.length === 4 ? detOutput.dims[2]! : detOutput.dims[0]!;
    const mapW = detOutput.dims.length === 4 ? detOutput.dims[3]! : detOutput.dims[1]!;

    const textBoxes = postprocessDet(probMap, mapH, mapW, origW, origH);
    console.log(`  Found ${textBoxes.length} text regions`);

    // Recognition on first 10 boxes
    const recT0 = performance.now();
    const texts: string[] = [];
    const maxBoxes = Math.min(textBoxes.length, 10);
    for (let i = 0; i < maxBoxes; i++) {
      try {
        const recTensor = await preprocessRec(pngBuf, textBoxes[i]!);
        const recResult = await recSession.run({ [recSession.inputNames[0]!]: recTensor });
        const recOutput = recResult[recSession.outputNames[0]!]!;
        const logits = recOutput.data as Float32Array;
        const seqLen = recOutput.dims[1]!;
        const vocabSize = recOutput.dims[2]!;
        const text = ctcDecode(logits, seqLen, vocabSize, dict);
        texts.push(text);
      } catch (err) {
        texts.push(`ERROR: ${(err as Error).message.slice(0, 60)}`);
      }
    }
    const recMs = performance.now() - recT0;

    console.log(`  Rec: ${recMs.toFixed(0)}ms for ${maxBoxes} boxes (${(recMs / maxBoxes).toFixed(0)}ms/box)`);
    console.log("  Sample texts:");
    for (let i = 0; i < Math.min(texts.length, 8); i++) {
      const box = textBoxes[i]!;
      const pos = `(${box.points[0]![0].toFixed(0)},${box.points[0]![1].toFixed(0)})`;
      console.log(`    ${pos.padEnd(12)} "${texts[i]!.slice(0, 80)}"`);
    }
    console.log();
  }

  console.log("Done.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
