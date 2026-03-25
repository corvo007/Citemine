/* eslint-disable @typescript-eslint/no-non-null-assertion -- TypedArray/token access with bounded indices */
/**
 * Table structure recognition using TableFormer ONNX (encoder + decoder).
 * Produces Markdown tables from cropped table images.
 */

import * as ort from "onnxruntime-node";
import { preprocessForTable, type BBox } from "@/Lib/ImagePreprocess";
import { TOKEN_IDS, parseOtslGrid, gridToMarkdown } from "./OtslDecoder";

const MAX_DECODE_STEPS = 512;

function argmax(logits: Float32Array): number {
  let maxIdx = 0;
  let maxVal = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i]! > maxVal) {
      maxVal = logits[i]!;
      maxIdx = i;
    }
  }
  return maxIdx;
}

/**
 * Run TableFormer on a table region and return OTSL token IDs.
 * Uses two-step decoder with KV cache for correct autoregressive generation.
 */
async function decodeTableTokens(
  encoderSession: ort.InferenceSession,
  decoderFirstSession: ort.InferenceSession,
  decoderNextSession: ort.InferenceSession,
  tableTensor: ort.Tensor,
): Promise<number[]> {
  // 1. Encoder: image → memory [784, 1, 512]
  const encResult = await encoderSession.run({ image: tableTensor });
  const memory = encResult["memory"]!;

  // 2. First decoder step: <start> → first token + initial cache
  const startToken = new ort.Tensor("int64", BigInt64Array.from([BigInt(TOKEN_IDS.START)]), [1, 1]);
  const firstResult = await decoderFirstSession.run({ token_id: startToken, memory });
  const firstLogits = firstResult["logits"]!.data as Float32Array;
  let cache = firstResult["cache"]!;

  const firstToken = argmax(firstLogits);
  const tokens: number[] = [firstToken];

  if (firstToken === TOKEN_IDS.END) return tokens;

  // 3. Subsequent steps with KV cache
  for (let step = 1; step < MAX_DECODE_STEPS; step++) {
    const tokenTensor = new ort.Tensor("int64", BigInt64Array.from([BigInt(tokens[tokens.length - 1]!)]), [1, 1]);
    const stepTensor = new ort.Tensor("int64", BigInt64Array.from([BigInt(step)]), [1]);

    const nextResult = await decoderNextSession.run({
      token_id: tokenTensor,
      memory,
      cache,
      step: stepTensor,
    });

    const logits = nextResult["logits"]!.data as Float32Array;
    cache = nextResult["new_cache"]!;

    const nextToken = argmax(logits);
    tokens.push(nextToken);

    if (nextToken === TOKEN_IDS.END) break;
  }

  return tokens;
}

/**
 * Recognize table structure from a page image + table bounding box.
 * Returns Markdown table string with cell texts extracted from PDF text layer.
 *
 * @param encoderSession       TableFormer encoder ONNX session
 * @param decoderFirstSession  TableFormer decoder first-step ONNX session
 * @param decoderNextSession   TableFormer decoder next-step ONNX session (with KV cache)
 * @param pngBuffer            Full page PNG image buffer
 * @param tableBox             Table bounding box in image coordinates
 * @param pdfPath              PDF file path (for text extraction)
 * @param pageNum              0-based page number
 */
export async function recognizeTable(
  encoderSession: ort.InferenceSession,
  decoderFirstSession: ort.InferenceSession,
  decoderNextSession: ort.InferenceSession,
  pngBuffer: Buffer,
  tableBox: BBox,
  pdfPath?: string,
  pageNum?: number,
): Promise<string> {
  // 1. Preprocess: crop + resize + normalize
  const tableTensor = await preprocessForTable(pngBuffer, tableBox);

  // 2. Run encoder + decoder with KV cache
  const tokenIds = await decodeTableTokens(encoderSession, decoderFirstSession, decoderNextSession, tableTensor);

  // 3. Parse OTSL → grid
  const grid = parseOtslGrid(tokenIds);
  if (grid.length === 0) return "";

  // 4. Fill cell texts from PDF text layer
  if (pdfPath != null && pageNum != null && grid.length > 0 && grid[0]!.length > 0) {
    const { extractTableCellTexts } = await import("@/Lib/PdfTextExtractor");
    const numRows = grid.length;
    const numCols = grid[0]!.length;
    const cellTexts = await extractTableCellTexts(pdfPath, pageNum, tableBox, numRows, numCols);

    // Map flat cell texts to grid (row-major, all cells including merge placeholders)
    let textIdx = 0;
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < grid[r]!.length; c++) {
        if (textIdx < cellTexts.length) {
          const cell = grid[r]![c]!;
          // Only fill content cells (not merge placeholders)
          if (
            cell.type === "fcel" ||
            cell.type === "ched" ||
            cell.type === "rhed" ||
            cell.type === "ecel" ||
            cell.type === "srow"
          ) {
            cell.text = cellTexts[textIdx]!;
          }
          textIdx++;
        }
      }
    }
  }

  // 5. Convert to Markdown
  return gridToMarkdown(grid);
}

/**
 * Extract cell texts from PDF text layer using grid-based bbox estimation.
 * Divides the table region into a uniform grid based on OTSL structure,
 * then extracts text from each cell's estimated position.
 */
export function estimateCellBBoxes(tableBox: BBox, grid: import("./OtslDecoder").OtslCell[][]): BBox[] {
  if (grid.length === 0 || grid[0]!.length === 0) return [];

  const numRows = grid.length;
  const numCols = grid[0]!.length;
  const cellWidth = (tableBox.x2 - tableBox.x1) / numCols;
  const cellHeight = (tableBox.y2 - tableBox.y1) / numRows;

  const bboxes: BBox[] = [];
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = grid[r]![c]!;
      if (
        cell.type === "fcel" ||
        cell.type === "ched" ||
        cell.type === "rhed" ||
        cell.type === "ecel" ||
        cell.type === "srow"
      ) {
        bboxes.push({
          x1: tableBox.x1 + c * cellWidth,
          y1: tableBox.y1 + r * cellHeight,
          x2: tableBox.x1 + (c + cell.colspan) * cellWidth,
          y2: tableBox.y1 + (r + cell.rowspan) * cellHeight,
        });
      }
    }
  }
  return bboxes;
}
