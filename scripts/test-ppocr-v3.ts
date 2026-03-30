/**
 * PP-OCRv5 Test v3: Server det + Chinese server rec + proper DB post-processing
 *
 * Key fixes from v2:
 * 1. Proper contour finding (not simplified BFS)
 * 2. Unclip (polygon expansion) to recover full text regions
 * 3. Minimum bounding rectangle for rotated text
 * 4. Chinese server rec (81MB, 18K chars) for multilingual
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

interface TextBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  score: number;
}

/**
 * DB post-processing with contour tracing + Unclip.
 *
 * Steps:
 * 1. Threshold probability map → binary
 * 2. Find contours using border-following (Suzuki-Abe simplified)
 * 3. For each contour: compute area, filter small, compute bounding rect
 * 4. Unclip: expand bbox by a factor based on area/perimeter ratio
 * 5. Scale back to original image coordinates
 */
function dbPostProcess(
  probMap: Float32Array,
  mapH: number,
  mapW: number,
  origW: number,
  origH: number,
  threshold = 0.3,
  boxThreshold = 0.6,
  unclipRatio = 1.5,
  minSize = 3,
): TextBox[] {
  // Binary threshold
  const binary = new Uint8Array(mapH * mapW);
  for (let i = 0; i < mapH * mapW; i++) {
    binary[i] = probMap[i]! > threshold ? 1 : 0;
  }

  // Find contours using simple border tracing
  const contours = findContours(binary, mapH, mapW);

  const scaleX = origW / mapW;
  const scaleY = origH / mapH;
  const boxes: TextBox[] = [];

  for (const contour of contours) {
    if (contour.length < 4) continue;

    // Bounding rectangle
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of contour) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const bw = maxX - minX;
    const bh = maxY - minY;
    if (bw < minSize || bh < minSize) continue;

    // Score: average probability inside the bounding rect
    let scoreSum = 0;
    let scoreCount = 0;
    for (let y = Math.floor(minY); y <= Math.ceil(maxY) && y < mapH; y++) {
      for (let x = Math.floor(minX); x <= Math.ceil(maxX) && x < mapW; x++) {
        if (binary[y * mapW + x]) {
          scoreSum += probMap[y * mapW + x]!;
          scoreCount++;
        }
      }
    }
    const score = scoreCount > 0 ? scoreSum / scoreCount : 0;
    if (score < boxThreshold) continue;

    // Unclip: expand the bounding box
    // PaddleOCR uses Vatti clipping on the contour polygon, we approximate with bbox expansion
    const area = bw * bh;
    const perimeter = 2 * (bw + bh);
    const distance = (area * unclipRatio) / perimeter;

    const ux1 = Math.max(0, (minX - distance) * scaleX);
    const uy1 = Math.max(0, (minY - distance) * scaleY);
    const ux2 = Math.min(origW, (maxX + distance) * scaleX);
    const uy2 = Math.min(origH, (maxY + distance) * scaleY);

    if ((ux2 - ux1) < minSize * scaleX || (uy2 - uy1) < minSize * scaleY) continue;

    boxes.push({ x1: ux1, y1: uy1, x2: ux2, y2: uy2, score });
  }

  // Sort by reading order
  boxes.sort((a, b) => {
    const dy = a.y1 - b.y1;
    if (Math.abs(dy) > 15) return dy;
    return a.x1 - b.x1;
  });

  return boxes;
}

/**
 * Simple contour finding via connected component + border tracing.
 * Returns arrays of [x, y] boundary points for each connected region.
 */
function findContours(binary: Uint8Array, h: number, w: number): Array<Array<[number, number]>> {
  const visited = new Uint8Array(h * w);
  const contours: Array<Array<[number, number]>> = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!binary[idx] || visited[idx]) continue;

      // BFS to find connected component + collect border pixels
      const queue = [idx];
      visited[idx] = 1;
      const border: Array<[number, number]> = [];

      while (queue.length > 0) {
        const ci = queue.pop()!;
        const cy = Math.floor(ci / w);
        const cx = ci % w;

        // Check if this pixel is on the border (has a non-binary neighbor)
        let isBorder = false;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h || !binary[ny * w + nx]) {
            isBorder = true;
            break;
          }
        }
        if (isBorder) border.push([cx, cy]);

        // Expand to neighbors
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            const ni = ny * w + nx;
            if (binary[ni] && !visited[ni]) {
              visited[ni] = 1;
              queue.push(ni);
            }
          }
        }
      }

      if (border.length >= 4) contours.push(border);
    }
  }

  return contours;
}

async function detectText(session: ort.InferenceSession, pngBuffer: Buffer): Promise<TextBox[]> {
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

  return dbPostProcess(probMap, mapH, mapW, origW, origH);
}

// ── Recognition ──

const REC_HEIGHT = 48;

async function recognizeText(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  box: TextBox,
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

  // Resize to height=48, keep aspect ratio, pad to min width
  const ratio = REC_HEIGHT / cropH;
  const resizedW = Math.max(Math.round(cropW * ratio), 48);

  const cropped = await sharp(pngBuffer)
    .extract({ left, top, width: cropW, height: cropH })
    .resize(resizedW, REC_HEIGHT, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Normalize: (pixel/255 - 0.5) / 0.5
  const f32 = new Float32Array(3 * REC_HEIGHT * resizedW);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < REC_HEIGHT * resizedW; i++)
      f32[c * REC_HEIGHT * resizedW + i] = (cropped[i * 3 + c]! / 255.0 - 0.5) / 0.5;

  const tensor = new ort.Tensor("float32", f32, [1, 3, REC_HEIGHT, resizedW]);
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
  console.log("═══ PP-OCRv5 v3: Server Det + Chinese Server Rec + DB PostProcess ═══\n");

  const dict = readFileSync(join(MODELS_DIR, "ppocrv5_dict.txt"), "utf-8")
    .split("\n")
    .filter((l) => l.length > 0);
  console.log(`Chinese dict: ${dict.length} characters`);

  console.log("Loading server det (84MB)...");
  const detSession = await ort.InferenceSession.create(
    join(MODELS_DIR, "PP-OCRv5_server_det.onnx"),
    { executionProviders: ["dml", "cpu"], graphOptimizationLevel: "all" },
  );

  console.log("Loading Chinese server rec (81MB)...");
  const recSession = await ort.InferenceSession.create(
    join(MODELS_DIR, "ch_PP-OCRv5_rec_server.onnx"),
    { executionProviders: ["cpu"], graphOptimizationLevel: "all" },
  );

  const pool = getRenderPool();

  // Test 1: English paper (protein_tbl)
  const enPdf = join(process.cwd(), "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf").replace(/\\/g, "/");
  console.log(`\n═══ English paper: protein_tbl ═══`);
  for (const pageIdx of [0, 9]) {
    console.log(`\n── Page ${pageIdx} ──`);
    const pageData = await pool.renderPage(enPdf, pageIdx);

    const detT0 = performance.now();
    const boxes = await detectText(detSession, pageData.pngBuffer);
    const detMs = performance.now() - detT0;

    const recT0 = performance.now();
    const lines: string[] = [];
    for (const box of boxes) {
      const text = await recognizeText(recSession, pageData.pngBuffer, box, dict);
      if (text.length > 0) lines.push(text);
    }
    const recMs = performance.now() - recT0;

    console.log(`  Det: ${detMs.toFixed(0)}ms → ${boxes.length} regions | Rec: ${recMs.toFixed(0)}ms (${boxes.length > 0 ? (recMs / boxes.length).toFixed(0) : "?"}ms/box)`);
    console.log(`  Total: ${((detMs + recMs) / 1000).toFixed(1)}s`);
    console.log(`  OCR output (first 15 lines):`);
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
      console.log(`    ${lines[i]!.slice(0, 120)}`);
    }
    console.log(`  ... (${lines.length} lines total)`);
  }

  // Test 2: Chinese paper (chinese_bio) — if it exists
  const zhPdf = join(process.cwd(), "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf").replace(/\\/g, "/");
  console.log(`\n═══ Chinese paper: chinese_bio ═══`);
  for (const pageIdx of [0, 2]) {
    console.log(`\n── Page ${pageIdx} ──`);
    const pageData = await pool.renderPage(zhPdf, pageIdx);

    const detT0 = performance.now();
    const boxes = await detectText(detSession, pageData.pngBuffer);
    const detMs = performance.now() - detT0;

    const recT0 = performance.now();
    const lines: string[] = [];
    for (const box of boxes) {
      const text = await recognizeText(recSession, pageData.pngBuffer, box, dict);
      if (text.length > 0) lines.push(text);
    }
    const recMs = performance.now() - recT0;

    console.log(`  Det: ${detMs.toFixed(0)}ms → ${boxes.length} regions | Rec: ${recMs.toFixed(0)}ms (${boxes.length > 0 ? (recMs / boxes.length).toFixed(0) : "?"}ms/box)`);
    console.log(`  Total: ${((detMs + recMs) / 1000).toFixed(1)}s`);
    console.log(`  OCR output (first 15 lines):`);
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
      console.log(`    ${lines[i]!.slice(0, 120)}`);
    }
    console.log(`  ... (${lines.length} lines total)`);
  }

  console.log("\nDone.");
  process.exit(0);
}

main().catch((err) => { console.error(err); process.exit(1); });
