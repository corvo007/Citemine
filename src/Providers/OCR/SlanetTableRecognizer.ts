/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Table structure recognition using PaddleOCR SLANet+ (via ONNX).
 *
 * Architecture: sequence-to-HTML — outputs HTML structure tokens + per-cell bounding boxes.
 * Native support for colspan/rowspan (unlike TATR's row×column grid approach).
 *
 * Model: slanet-plus.onnx (~7MB) from RapidTable, Apache 2.0 license.
 * Speed: ~100ms/table on CPU.
 *
 * Vocabulary: 48 raw tokens + "sos" + "eos" = 50 total.
 * Read from model metadata (key "character") at load time.
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import type { BBox } from "@/Providers/OCR/ImagePreprocess";
import { PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";

const SLANET_INPUT_SIZE = 488;
const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

// ── Vocabulary (SLANet+ / table_structure_dict_ch.txt) ──────
// Index 0 = "sos" (prepended), last = "eos" (appended).
// Middle entries from model metadata, order: thead/tbody/tr/td structure + colspan/rowspan attrs.
const VOCAB = [
  "sos", // 0
  "<thead>", // 1
  "</thead>", // 2
  "<tbody>", // 3
  "</tbody>", // 4
  "<tr>", // 5
  "</tr>", // 6
  "<td", // 7  (partial tag — expects attributes then ">")
  ">", // 8
  "</td>", // 9
  ' colspan="2"', // 10
  ' colspan="3"', // 11
  ' colspan="4"', // 12
  ' colspan="5"', // 13
  ' colspan="6"', // 14
  ' colspan="7"', // 15
  ' colspan="8"', // 16
  ' colspan="9"', // 17
  ' colspan="10"', // 18
  ' colspan="11"', // 19
  ' colspan="12"', // 20
  ' colspan="13"', // 21
  ' colspan="14"', // 22
  ' colspan="15"', // 23
  ' colspan="16"', // 24
  ' colspan="17"', // 25
  ' colspan="18"', // 26
  ' colspan="19"', // 27
  ' colspan="20"', // 28
  ' rowspan="2"', // 29
  ' rowspan="3"', // 30
  ' rowspan="4"', // 31
  ' rowspan="5"', // 32
  ' rowspan="6"', // 33
  ' rowspan="7"', // 34
  ' rowspan="8"', // 35
  ' rowspan="9"', // 36
  ' rowspan="10"', // 37
  ' rowspan="11"', // 38
  ' rowspan="12"', // 39
  ' rowspan="13"', // 40
  ' rowspan="14"', // 41
  ' rowspan="15"', // 42
  ' rowspan="16"', // 43
  ' rowspan="17"', // 44
  ' rowspan="18"', // 45
  ' rowspan="19"', // 46
  ' rowspan="20"', // 47
  "<td></td>", // 48 (simple cell, no attributes)
  "eos", // 49
];

const SOS_IDX = 0;
const EOS_IDX = 49;

// ── Preprocessing ──────────────────────────────────────────

async function preprocess(
  pngBuffer: Buffer,
  tableBox: BBox,
): Promise<{
  tensor: ort.Tensor;
  ratioH: number;
  ratioW: number;
}> {
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width ?? 1;
  const imgH = meta.height ?? 1;

  // Crop table region (clamp to image bounds)
  const left = Math.max(0, Math.min(Math.round(tableBox.x1), imgW - 1));
  const top = Math.max(0, Math.min(Math.round(tableBox.y1), imgH - 1));
  const width = Math.max(1, Math.min(Math.round(tableBox.x2) - left, imgW - left));
  const height = Math.max(1, Math.min(Math.round(tableBox.y2) - top, imgH - top));

  // Tall/narrow tables (height > width * 1.5) get width crushed to ~200px when scaling by
  // longest side, destroying column separator lines. Fix: use fill-resize (stretch to 488×488)
  // which preserves column detail at the cost of aspect distortion. Row structure is recovered
  // via text matching, not pixel coordinates, so vertical distortion is harmless.
  const isTall = height > width * 1.5;
  let newW: number;
  let newH: number;
  let resizedRaw: Buffer;

  if (isTall) {
    newW = SLANET_INPUT_SIZE;
    newH = SLANET_INPUT_SIZE;
    resizedRaw = await sharp(pngBuffer)
      .extract({ left, top, width, height })
      .resize(SLANET_INPUT_SIZE, SLANET_INPUT_SIZE, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer();
  } else {
    const ratio = SLANET_INPUT_SIZE / Math.max(height, width);
    newW = Math.round(width * ratio);
    newH = Math.round(height * ratio);
    resizedRaw = await sharp(pngBuffer)
      .extract({ left, top, width, height })
      .resize(newW, newH, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer();
  }

  // ImageNet normalize + zero-pad to 488×488, HWC → CHW
  const f32 = new Float32Array(3 * SLANET_INPUT_SIZE * SLANET_INPUT_SIZE);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < newH; y++) {
      for (let x = 0; x < newW; x++) {
        const srcIdx = (y * newW + x) * 3 + c;
        const dstIdx = c * SLANET_INPUT_SIZE * SLANET_INPUT_SIZE + y * SLANET_INPUT_SIZE + x;
        f32[dstIdx] = (resizedRaw[srcIdx]! / 255.0 - IMAGENET_MEAN[c]!) / IMAGENET_STD[c]!;
      }
    }
  }

  return {
    tensor: new ort.Tensor("float32", f32, [1, 3, SLANET_INPUT_SIZE, SLANET_INPUT_SIZE]),
    ratioH: newH / height,
    ratioW: newW / width,
  };
}

// ── Decoding ───────────────────────────────────────────────

interface CellBBox {
  bbox: BBox; // in original crop coordinates (before resize)
}

interface DecodeResult {
  tokens: string[];
  cells: CellBBox[];
}

function decode(
  structureProbs: Float32Array,
  bboxPreds: Float32Array,
  seqLen: number,
  vocabSize: number,
  locRegNum: number,
  ratioH: number,
  ratioW: number,
): DecodeResult {
  const tokens: string[] = [];
  const cells: CellBBox[] = [];

  for (let i = 0; i < seqLen; i++) {
    // Greedy: argmax over vocabulary
    let bestIdx = 0;
    let bestProb = -Infinity;
    const offset = i * vocabSize;
    for (let v = 0; v < vocabSize; v++) {
      const prob = structureProbs[offset + v]!;
      if (prob > bestProb) {
        bestProb = prob;
        bestIdx = v;
      }
    }

    if (i > 0 && bestIdx === EOS_IDX) break;
    if (bestIdx === SOS_IDX || bestIdx === EOS_IDX) continue;

    const token = VOCAB[bestIdx];
    if (token == null) continue;
    tokens.push(token);

    // Extract bbox for cell-opening tokens
    if (token === "<td></td>" || token === "<td") {
      const bOffset = i * locRegNum;
      const xs: number[] = [];
      const ys: number[] = [];
      for (let k = 0; k < locRegNum; k += 2) {
        xs.push((bboxPreds[bOffset + k]! * SLANET_INPUT_SIZE) / ratioW);
        ys.push((bboxPreds[bOffset + k + 1]! * SLANET_INPUT_SIZE) / ratioH);
      }
      cells.push({
        bbox: { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) },
      });
    }
  }

  return { tokens, cells };
}

// ── HTML → Markdown conversion ─────────────────────────────

interface TextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function matchTextInCell(textLines: TextLine[], cellBox: BBox, cropOffset: BBox): string {
  const z = PDF_RENDER_ZOOM;
  // cellBox is in crop-pixel coords → convert to PDF coords.
  // Note: for rotated tables, cropOffset is {x1:0, y1:0, ...} and textLines are
  // already in crop-relative PDF coords (transformed by prepareRotatedTable).
  const pdfBox = {
    x1: (cellBox.x1 + cropOffset.x1) / z,
    y1: (cellBox.y1 + cropOffset.y1) / z,
    x2: (cellBox.x2 + cropOffset.x1) / z,
    y2: (cellBox.y2 + cropOffset.y1) / z,
  };

  const matched: Array<{ text: string; x: number; y: number }> = [];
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
  return matched
    .map((t) => t.text)
    .join(" ")
    .trim();
}

function tokensToMarkdown(tokens: string[], cells: CellBBox[], textLines: TextLine[], tableBox: BBox): string {
  const rows: Array<Array<{ text: string; colspan: number }>> = [];
  let currentRow: Array<{ text: string; colspan: number }> = [];
  let cellIdx = 0;
  let inThead = false;
  let headerRowCount = 0;
  let pendingColspan = 1;

  for (const tok of tokens) {
    if (tok === "<thead>") {
      inThead = true;
    } else if (tok === "</thead>") {
      inThead = false;
    } else if (tok === "<tr>") {
      currentRow = [];
    } else if (tok === "</tr>") {
      if (currentRow.length > 0) {
        rows.push(currentRow);
        if (inThead) headerRowCount = rows.length;
      }
    } else if (tok === "<td></td>") {
      const cell = cells[cellIdx++];
      const text = cell ? matchTextInCell(textLines, cell.bbox, tableBox) : "";
      currentRow.push({ text, colspan: 1 });
    } else if (tok === "<td") {
      pendingColspan = 1;
    } else if (tok.startsWith(' colspan="')) {
      const m = tok.match(/colspan="(\d+)"/);
      if (m) pendingColspan = parseInt(m[1]!);
    } else if (tok === "</td>") {
      const cell = cells[cellIdx++];
      const text = cell ? matchTextInCell(textLines, cell.bbox, tableBox) : "";
      currentRow.push({ text, colspan: pendingColspan });
      pendingColspan = 1;
    }
    // ">" and rowspan attrs are tracked but don't create cells
  }

  if (rows.length === 0) return "";

  // Determine actual column count
  const numCols = Math.max(...rows.map((r) => r.reduce((s, c) => s + c.colspan, 0)));
  if (numCols === 0) return "";

  const mdLines: string[] = [];
  const headerEnd = headerRowCount > 0 ? headerRowCount - 1 : 0;

  for (let r = 0; r < rows.length; r++) {
    const cells: string[] = [];
    for (const cell of rows[r]!) {
      cells.push(cell.text);
      for (let i = 1; i < cell.colspan; i++) cells.push("");
    }
    while (cells.length < numCols) cells.push("");
    mdLines.push("| " + cells.join(" | ") + " |");

    if (r === headerEnd) {
      mdLines.push("| " + cells.map(() => "---").join(" | ") + " |");
    }
  }

  return mdLines.join("\n");
}

// ── Public API ─────────────────────────────────────────────

/**
 * Recognize table structure using SLANet+ ONNX.
 * Returns Markdown table string (empty string if recognition fails).
 *
 * @param session  Pre-loaded SLANet ONNX session
 * @param pngBuffer  Full page PNG (2x zoom)
 * @param tableBox  Bounding box of the table region in image pixel coordinates
 * @param textLines  PDF text lines from the page (for cell text matching)
 */
export async function recognizeTableSlanet(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  tableBox: BBox,
  textLines: TextLine[],
): Promise<string> {
  const { tensor, ratioH, ratioW } = await preprocess(pngBuffer, tableBox);

  const result = await session.run({ x: tensor });
  const bboxPreds = result["save_infer_model/scale_0.tmp_0"]!.data as Float32Array;
  const structProbs = result["save_infer_model/scale_1.tmp_0"]!.data as Float32Array;
  const seqLen = result["save_infer_model/scale_1.tmp_0"]!.dims[1]!;
  const vocabSize = result["save_infer_model/scale_1.tmp_0"]!.dims[2]!;
  const locRegNum = result["save_infer_model/scale_0.tmp_0"]!.dims[2]!;

  const { tokens, cells } = decode(structProbs, bboxPreds, seqLen, vocabSize, locRegNum, ratioH, ratioW);
  return tokensToMarkdown(tokens, cells, textLines, tableBox);
}
