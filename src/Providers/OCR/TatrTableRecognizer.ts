/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Table structure recognition using Microsoft Table Transformer (TATR v1.1).
 * Single forward pass (~100ms/table) — replaces autoregressive TableFormer.
 *
 * Output: row + column detections → cell grid → Markdown table.
 * Labels: 0=table, 1=column, 2=row, 3=column_header, 4=projected_row_header, 5=spanning_cell
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import type { BBox } from "@/Providers/OCR/ImagePreprocess";
import { PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";

const TATR_INPUT_SIZE = 800;

/**
 * 1D IoU-based NMS for rows (Y axis) or columns (X axis).
 * Removes overlapping detections — keeps the larger one.
 */
function nmsBoxes(boxes: BBox[], iouThreshold: number, axis: "x" | "y"): BBox[] {
  if (boxes.length <= 1) return boxes;

  // Sort by size descending (larger boxes first)
  const sorted = [...boxes].sort((a, b) => {
    const sizeA = axis === "y" ? a.y2 - a.y1 : a.x2 - a.x1;
    const sizeB = axis === "y" ? b.y2 - b.y1 : b.x2 - b.x1;
    return sizeB - sizeA;
  });

  const kept: BBox[] = [];
  for (const box of sorted) {
    const lo = axis === "y" ? box.y1 : box.x1;
    const hi = axis === "y" ? box.y2 : box.x2;
    const len = hi - lo;

    let dominated = false;
    for (const existing of kept) {
      const elo = axis === "y" ? existing.y1 : existing.x1;
      const ehi = axis === "y" ? existing.y2 : existing.x2;
      const elen = ehi - elo;

      const overlap = Math.max(0, Math.min(hi, ehi) - Math.max(lo, elo));
      const iou = overlap / Math.min(len, elen); // overlap relative to smaller
      if (iou > iouThreshold) {
        dominated = true;
        break;
      }
    }
    if (!dominated) kept.push(box);
  }
  return kept;
}

const LABEL_MAP: Record<number, string> = {
  0: "table",
  1: "table column",
  2: "table row",
  3: "table column header",
  4: "table projected row header",
  5: "table spanning cell",
};

/**
 * Run TATR on a cropped table image.
 * Returns row and column detections in original image pixel coordinates.
 */
async function detectTableStructure(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  tableBox: BBox,
): Promise<{ rows: BBox[]; cols: BBox[]; headers: BBox[] }> {
  // Crop table region
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width ?? 1;
  const imgH = meta.height ?? 1;
  const left = Math.max(0, Math.min(Math.round(tableBox.x1), imgW - 1));
  const top = Math.max(0, Math.min(Math.round(tableBox.y1), imgH - 1));
  const width = Math.max(1, Math.min(Math.round(tableBox.x2) - left, imgW - left));
  const height = Math.max(1, Math.min(Math.round(tableBox.y2) - top, imgH - top));

  // Resize to TATR input size and normalize
  const rawBuf = await sharp(pngBuffer)
    .extract({ left, top, width, height })
    .resize(TATR_INPUT_SIZE, TATR_INPUT_SIZE, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Convert to float32 CHW, normalize with ImageNet mean/std
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const float32 = new Float32Array(3 * TATR_INPUT_SIZE * TATR_INPUT_SIZE);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < TATR_INPUT_SIZE * TATR_INPUT_SIZE; i++) {
      float32[c * TATR_INPUT_SIZE * TATR_INPUT_SIZE + i] = (rawBuf[i * 3 + c]! / 255.0 - mean[c]!) / std[c]!;
    }
  }

  const tensor = new ort.Tensor("float32", float32, [1, 3, TATR_INPUT_SIZE, TATR_INPUT_SIZE]);
  const results = await session.run({ pixel_values: tensor });

  const logits = results["logits"]!.data as Float32Array; // [1, 125, 7]
  const boxes = results["pred_boxes"]!.data as Float32Array; // [1, 125, 4] cx,cy,w,h normalized

  const numQueries = 125;
  const numClasses = 7;
  const SCORE_THRESHOLD = 0.5;

  const rows: BBox[] = [];
  const cols: BBox[] = [];
  const headers: BBox[] = [];

  for (let i = 0; i < numQueries; i++) {
    // Softmax to get class probabilities
    const offset = i * numClasses;
    const logitSlice: number[] = [];
    for (let c = 0; c < numClasses; c++) logitSlice.push(logits[offset + c]!);
    const maxLogit = Math.max(...logitSlice);
    const exps = logitSlice.map((l) => Math.exp(l - maxLogit));
    const sumExp = exps.reduce((a, b) => a + b, 0);
    const probs = exps.map((e) => e / sumExp);

    let bestClass = 0;
    let bestProb = 0;
    for (let c = 0; c < numClasses; c++) {
      if (probs[c]! > bestProb) {
        bestProb = probs[c]!;
        bestClass = c;
      }
    }

    // Skip "no object" class (index 6) and low confidence
    if (bestClass === numClasses - 1) continue;
    if (bestProb < SCORE_THRESHOLD) continue;

    const label = LABEL_MAP[bestClass];
    if (label == null) continue;

    // Box is cx,cy,w,h normalized [0,1] relative to crop → convert to image pixel coords
    const cx = boxes[i * 4]! * width + left;
    const cy = boxes[i * 4 + 1]! * height + top;
    const bw = boxes[i * 4 + 2]! * width;
    const bh = boxes[i * 4 + 3]! * height;
    const bbox: BBox = { x1: cx - bw / 2, y1: cy - bh / 2, x2: cx + bw / 2, y2: cy + bh / 2 };

    if (label === "table row") rows.push(bbox);
    else if (label === "table column") cols.push(bbox);
    else if (label === "table column header") headers.push(bbox);
  }

  // NMS: remove overlapping detections within each category
  const deduped_rows = nmsBoxes(rows, 0.5, "y");
  const deduped_cols = nmsBoxes(cols, 0.5, "x");

  // Sort rows by Y, columns by X
  deduped_rows.sort((a, b) => a.y1 - b.y1);
  deduped_cols.sort((a, b) => a.x1 - b.x1);

  return { rows: deduped_rows, cols: deduped_cols, headers };
}

interface TextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Build Markdown table from row/column structure + text lines.
 */
function buildMarkdownFromStructure(
  rows: BBox[],
  cols: BBox[],
  headers: BBox[],
  textLines: TextLine[],
  _tableBox: BBox,
): string {
  if (rows.length === 0 || cols.length === 0) return "";

  const zoom = PDF_RENDER_ZOOM;
  const numRows = rows.length;
  const numCols = cols.length;

  // Build grid: intersect each row with each column to get cell bbox
  const grid: string[][] = [];
  for (let r = 0; r < numRows; r++) {
    const row: string[] = [];
    for (let c = 0; c < numCols; c++) {
      // Cell bbox = intersection of row and column
      const cellBox: BBox = {
        x1: cols[c]!.x1,
        y1: rows[r]!.y1,
        x2: cols[c]!.x2,
        y2: rows[r]!.y2,
      };

      // Convert to PDF coords and match text
      const pdfBox = {
        x1: cellBox.x1 / zoom,
        y1: cellBox.y1 / zoom,
        x2: cellBox.x2 / zoom,
        y2: cellBox.y2 / zoom,
      };

      const matched: TextLine[] = [];
      for (const line of textLines) {
        const lr = line.x + line.w;
        const lb = line.y + line.h;
        if (line.x < pdfBox.x2 && lr > pdfBox.x1 && line.y < pdfBox.y2 && lb > pdfBox.y1) {
          matched.push(line);
        }
      }
      matched.sort((a, b) => {
        const dy = a.y - b.y;
        if (Math.abs(dy) > 2) return dy;
        return a.x - b.x;
      });

      row.push(
        matched
          .map((t) => t.text)
          .join(" ")
          .trim(),
      );
    }
    grid.push(row);
  }

  // Determine header row count
  let headerRows = 0;
  if (headers.length > 0) {
    // Header row = rows whose Y overlaps with any header detection
    for (let r = 0; r < numRows; r++) {
      const rowMidY = (rows[r]!.y1 + rows[r]!.y2) / 2;
      if (headers.some((h) => rowMidY >= h.y1 && rowMidY <= h.y2)) {
        headerRows = r + 1;
      }
    }
  }
  if (headerRows === 0) headerRows = 1; // default first row as header

  // Build Markdown
  const lines: string[] = [];
  for (let r = 0; r < grid.length; r++) {
    lines.push("| " + grid[r]!.join(" | ") + " |");
    if (r === headerRows - 1) {
      lines.push("| " + grid[r]!.map(() => "---").join(" | ") + " |");
    }
  }

  return lines.join("\n");
}

/**
 * Recognize table using TATR: single forward pass + text matching.
 * ~100ms per table (vs TableFormer ~1500ms).
 */
export async function recognizeTableTatr(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  tableBox: BBox,
  textLines: TextLine[],
): Promise<string> {
  const { rows, cols, headers } = await detectTableStructure(session, pngBuffer, tableBox);

  if (rows.length === 0 || cols.length === 0) return "";

  return buildMarkdownFromStructure(rows, cols, headers, textLines, tableBox);
}
