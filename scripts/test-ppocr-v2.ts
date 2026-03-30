/**
 * PP-OCRv5 Test v2: Server det (84MB) + Latin rec (7.5MB)
 *
 * Correct preprocessing:
 * - Det: longest side 960, pad to 32x, ImageNet normalize
 * - Rec: height=48 (NOT 32), normalize mean=0.5 std=0.5, variable width
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getRenderPool } from "@/Lib/PdfRenderPool";
import { getPageCount } from "@/Lib/PdfTextExtractor";

const MODELS_DIR = join(process.cwd(), "models", "ppocr");

// ── Detection ──

const DET_LIMIT = 960;
const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

async function detectText(session: ort.InferenceSession, pngBuffer: Buffer) {
  const meta = await sharp(pngBuffer).metadata();
  const origW = meta.width!;
  const origH = meta.height!;

  const ratio = Math.min(DET_LIMIT / origW, DET_LIMIT / origH, 1.0);
  const newW = Math.ceil(Math.round(origW * ratio) / 32) * 32;
  const newH = Math.ceil(Math.round(origH * ratio) / 32) * 32;

  const resized = await sharp(pngBuffer)
    .resize(newW, newH, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  const f32 = new Float32Array(3 * newH * newW);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < newH * newW; i++)
      f32[c * newH * newW + i] = (resized[i * 3 + c]! / 255.0 - DET_MEAN[c]!) / DET_STD[c]!;

  const tensor = new ort.Tensor("float32", f32, [1, 3, newH, newW]);
  const result = await session.run({ [session.inputNames[0]!]: tensor });
  const output = result[session.outputNames[0]!]!;
  const probMap = output.data as Float32Array;
  const mapH = output.dims[2]!;
  const mapW = output.dims[3]!;

  // Find text regions via threshold + connected components
  const threshold = 0.3;
  const boxes: Array<{ x1: number; y1: number; x2: number; y2: number; score: number }> = [];
  const visited = new Uint8Array(mapH * mapW);

  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const idx = y * mapW + x;
      if (probMap[idx]! <= threshold || visited[idx]) continue;

      // BFS flood fill
      const queue = [idx];
      visited[idx] = 1;
      let minX = x, maxX = x, minY = y, maxY = y;
      let area = 0, scoreSum = 0;

      while (queue.length > 0) {
        const ci = queue.pop()!;
        const cy = Math.floor(ci / mapW);
        const cx = ci % mapW;
        area++;
        scoreSum += probMap[ci]!;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (const [nx, ny] of [[cx-1,cy],[cx+1,cy],[cx,cy-1],[cx,cy+1]]) {
          if (nx! >= 0 && nx! < mapW && ny! >= 0 && ny! < mapH) {
            const ni = ny! * mapW + nx!;
            if (probMap[ni]! > threshold && !visited[ni]) {
              visited[ni] = 1;
              queue.push(ni);
            }
          }
        }
      }

      // Filter small regions
      const scaleX = origW / mapW;
      const scaleY = origH / mapH;
      const bw = (maxX - minX) * scaleX;
      const bh = (maxY - minY) * scaleY;
      if (bw * bh < 50) continue;

      boxes.push({
        x1: minX * scaleX,
        y1: minY * scaleY,
        x2: (maxX + 1) * scaleX,
        y2: (maxY + 1) * scaleY,
        score: scoreSum / area,
      });
    }
  }

  // Sort by reading order (top-to-bottom, left-to-right)
  boxes.sort((a, b) => {
    const dy = a.y1 - b.y1;
    if (Math.abs(dy) > 15) return dy;
    return a.x1 - b.x1;
  });

  return boxes;
}

// ── Recognition ──

const REC_HEIGHT = 48;
const REC_MEAN = 0.5;
const REC_STD = 0.5;

async function recognizeText(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  box: { x1: number; y1: number; x2: number; y2: number },
  dict: string[],
): Promise<string> {
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width!;
  const imgH = meta.height!;

  const left = Math.max(0, Math.floor(box.x1));
  const top = Math.max(0, Math.floor(box.y1));
  const right = Math.min(imgW, Math.ceil(box.x2));
  const bottom = Math.min(imgH, Math.ceil(box.y2));
  const cropW = right - left;
  const cropH = bottom - top;
  if (cropW <= 0 || cropH <= 0) return "";

  // Resize to height=48, keep aspect ratio
  const ratio = REC_HEIGHT / cropH;
  const resizedW = Math.max(1, Math.round(cropW * ratio));
  const paddedW = Math.max(resizedW, 48); // minimum width

  const cropped = await sharp(pngBuffer)
    .extract({ left, top, width: cropW, height: cropH })
    .resize(paddedW, REC_HEIGHT, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Normalize: (pixel/255 - 0.5) / 0.5 = pixel/127.5 - 1
  const f32 = new Float32Array(3 * REC_HEIGHT * paddedW);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < REC_HEIGHT * paddedW; i++)
      f32[c * REC_HEIGHT * paddedW + i] = (cropped[i * 3 + c]! / 255.0 - REC_MEAN) / REC_STD;

  const tensor = new ort.Tensor("float32", f32, [1, 3, REC_HEIGHT, paddedW]);
  const result = await session.run({ [session.inputNames[0]!]: tensor });
  const output = result[session.outputNames[0]!]!;
  const logits = output.data as Float32Array;
  const seqLen = output.dims[1]!;
  const vocabSize = output.dims[2]!;

  // CTC greedy decode: index 0 = blank, index 1..N = dict[0..N-1]
  let prevIdx = 0;
  const chars: string[] = [];
  for (let t = 0; t < seqLen; t++) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let v = 0; v < vocabSize; v++) {
      const val = logits[t * vocabSize + v]!;
      if (val > bestVal) { bestVal = val; bestIdx = v; }
    }
    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      const charIdx = bestIdx - 1;
      if (charIdx >= 0 && charIdx < dict.length) {
        chars.push(dict[charIdx]!);
      }
    }
    prevIdx = bestIdx;
  }
  return chars.join("").trim();
}

// ── Main ──

async function main() {
  console.log("═══ PP-OCRv5: Server Det + Latin Rec ═══\n");

  const dict = readFileSync(join(MODELS_DIR, "ppocrv5_latin_dict.txt"), "utf-8")
    .split("\n")
    .filter((l) => l.length > 0);
  console.log(`Latin dict: ${dict.length} characters\n`);

  // Load server det (bigger, more accurate)
  console.log("Loading server detection model (84MB)...");
  const detSession = await ort.InferenceSession.create(
    join(MODELS_DIR, "PP-OCRv5_server_det.onnx"),
    { executionProviders: ["dml", "cpu"], graphOptimizationLevel: "all" },
  );

  console.log("Loading Latin recognition model (7.5MB)...");
  const recSession = await ort.InferenceSession.create(
    join(MODELS_DIR, "latin_PP-OCRv5_rec.onnx"),
    { executionProviders: ["cpu"], graphOptimizationLevel: "all" },
  );
  console.log(`  Rec output classes: check at runtime\n`);

  const pool = getRenderPool();

  // Test on protein_tbl pages 0 and 9
  const testPdf = join(process.cwd(), "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf").replace(/\\/g, "/");
  const pageCount = getPageCount(testPdf);

  for (const pageIdx of [0, 9]) {
    if (pageIdx >= pageCount) continue;
    console.log(`── Page ${pageIdx} ──`);
    const pageData = await pool.renderPage(testPdf, pageIdx);

    // Detection
    const detT0 = performance.now();
    const boxes = await detectText(detSession, pageData.pngBuffer);
    const detMs = performance.now() - detT0;
    console.log(`  Detection: ${detMs.toFixed(0)}ms → ${boxes.length} text regions`);

    // Recognition (all boxes)
    const recT0 = performance.now();
    const texts: string[] = [];
    for (const box of boxes) {
      const text = await recognizeText(recSession, pageData.pngBuffer, box, dict);
      texts.push(text);
    }
    const recMs = performance.now() - recT0;
    console.log(`  Recognition: ${recMs.toFixed(0)}ms for ${boxes.length} boxes (${boxes.length > 0 ? (recMs / boxes.length).toFixed(0) : "?"}ms/box)`);
    console.log(`  Total: ${((detMs + recMs) / 1000).toFixed(1)}s\n`);

    // Show all recognized text (combine into reading order)
    const fullText = texts.filter((t) => t.length > 0).join("\n");
    const lines = fullText.split("\n");
    console.log("  Full OCR output (first 20 lines):");
    for (let i = 0; i < Math.min(lines.length, 20); i++) {
      console.log(`    ${lines[i]!.slice(0, 120)}`);
    }
    console.log(`  ... (${lines.length} total lines, ${fullText.length} chars)\n`);
  }

  console.log("Done.");
  process.exit(0);
}

main().catch((err) => { console.error(err); process.exit(1); });
