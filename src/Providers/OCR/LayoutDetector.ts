/* eslint-disable @typescript-eslint/no-non-null-assertion -- bbox tuple/TypedArray access, indices guaranteed in-range */
/**
 * Layout detection using DocLayout-YOLO ONNX (YOLOv10).
 * Detects 10 document element categories, returns sorted by reading order.
 *
 * Switched from Docling Layout Heron (RT-DETR v2) to DocLayout-YOLO for:
 *   - Separate figure_caption / table_caption labels (direct caption association)
 *   - "abandon" label for page headers/footers (explicit, not heuristic)
 *   - Lower false positive rate for table detection (YOLO vs Transformer)
 */

import type * as ort from "onnxruntime-node";
import { preprocessForLayout, preprocessBatchForLayout } from "@/Providers/OCR/ImagePreprocess";

// ── Label Map (from DocLayout-YOLO metadata) ─────────────────

const LABEL_MAP: Record<number, string> = {
  0: "Title",
  1: "Text",
  2: "Abandon",
  3: "Figure",
  4: "Figure-caption",
  5: "Table",
  6: "Table-caption",
  7: "Table-footnote",
  8: "Formula",
  9: "Formula-caption",
};

/** Ignored during reading order sort (not reading content). */
const IGNORED_LABELS = new Set(["Abandon"]);

export interface Detection {
  label: string;
  labelId: number;
  score: number;
  /** Bounding box in original image pixel coordinates [x1, y1, x2, y2]. */
  box: [number, number, number, number];
}

// ── IoU-based dedup ─────────────────────────────────────────

function iou(a: Detection, b: Detection): number {
  const x1 = Math.max(a.box[0], b.box[0]);
  const y1 = Math.max(a.box[1], b.box[1]);
  const x2 = Math.min(a.box[2], b.box[2]);
  const y2 = Math.min(a.box[3], b.box[3]);
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (intersection === 0) return 0;
  const areaA = (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]);
  const areaB = (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]);
  return intersection / (areaA + areaB - intersection);
}

/** Remove overlapping detections (IoU > threshold, keep higher score). */
function dedup(detections: Detection[], iouThreshold = 0.5): Detection[] {
  // Sort by score descending
  const sorted = [...detections].sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  const suppressed = new Set<number>();

  for (let i = 0; i < sorted.length; i++) {
    if (suppressed.has(i)) continue;
    kept.push(sorted[i]!);
    for (let j = i + 1; j < sorted.length; j++) {
      if (suppressed.has(j)) continue;
      if (iou(sorted[i]!, sorted[j]!) > iouThreshold) {
        suppressed.add(j);
      }
    }
  }
  return kept;
}

// ── Reading Order Sort ──────────────────────────────────────

/**
 * Sort detections by reading order.
 *
 * Strategy:
 * 1. Classify each detection as full-width, left-column, or right-column
 * 2. Full-width elements create vertical "bands" that break column flow
 * 3. Within each band: read left column top-to-bottom, then right column top-to-bottom
 * 4. This correctly handles: single-column, dual-column, mixed layouts,
 *    and full-width figures/tables interrupting dual-column text
 */
function sortReadingOrder(detections: Detection[], imageWidth: number): Detection[] {
  const content = detections.filter((d) => !IGNORED_LABELS.has(d.label));
  if (content.length === 0) return [];

  const midX = imageWidth / 2;
  const margin = imageWidth * 0.12; // 12% margin for column boundary

  // Classify each detection
  const fullWidth: Detection[] = [];
  const leftCol: Detection[] = [];
  const rightCol: Detection[] = [];

  for (const d of content) {
    const boxMidX = (d.box[0] + d.box[2]) / 2;
    const boxWidth = d.box[2] - d.box[0];
    // Full-width: spans > 55% of page width (slightly lower threshold for figures with margins)
    if (boxWidth > imageWidth * 0.55) {
      fullWidth.push(d);
    } else if (boxMidX < midX - margin) {
      leftCol.push(d);
    } else if (boxMidX > midX + margin) {
      rightCol.push(d);
    } else {
      // Ambiguous center region — assign to closest column
      if (boxMidX <= midX) leftCol.push(d);
      else rightCol.push(d);
    }
  }

  const byY = (a: Detection, b: Detection): number => a.box[1] - b.box[1];
  fullWidth.sort(byY);
  leftCol.sort(byY);
  rightCol.sort(byY);

  // Single column: no detections split across columns
  if (leftCol.length === 0 || rightCol.length === 0) {
    return [...fullWidth, ...leftCol, ...rightCol].sort(byY);
  }

  // ── Dual column with vertical bands ──
  // Full-width elements create band boundaries. Within each band:
  //   left column (by Y) → right column (by Y)
  // This ensures correct reading order when a full-width figure interrupts columns.

  // Build band boundaries from full-width element tops and bottoms
  const bandBounds: number[] = [0]; // start of page
  for (const fw of fullWidth) {
    bandBounds.push(fw.box[1]); // top of full-width element
    bandBounds.push(fw.box[3]); // bottom of full-width element
  }
  bandBounds.push(Infinity); // end of page

  const result: Detection[] = [];

  for (let b = 0; b < bandBounds.length - 1; b += 2) {
    const bandTop = bandBounds[b]!;
    const bandBottom = bandBounds[b + 1]!;

    // Collect column items in this band
    const bandLeft = leftCol.filter((d) => d.box[1] >= bandTop - 10 && d.box[1] < bandBottom + 10);
    const bandRight = rightCol.filter((d) => d.box[1] >= bandTop - 10 && d.box[1] < bandBottom + 10);

    // Within band: left column first, then right column (both sorted by Y)
    bandLeft.sort(byY);
    bandRight.sort(byY);
    result.push(...bandLeft, ...bandRight);

    // Add the full-width element that creates the next boundary (if any)
    if (b + 1 < bandBounds.length - 1) {
      const fwIdx = b / 2;
      if (fwIdx < fullWidth.length) result.push(fullWidth[fwIdx]!);
    }
  }

  return result;
}

// ── Main API ────────────────────────────────────────────────

export interface LayoutResult {
  detections: Detection[];
  inferenceMs: number;
  origWidth: number;
  origHeight: number;
}

/**
 * Run layout detection on a page image.
 * Returns detections sorted by reading order, with overlaps removed.
 */
export async function detectLayout(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  confidenceThreshold = 0.25,
): Promise<LayoutResult> {
  const { imageTensor, origWidth, origHeight } = await preprocessForLayout(pngBuffer);

  const t0 = performance.now();
  const results = await session.run({ images: imageTensor });
  const inferenceMs = performance.now() - t0;

  // YOLOv10 output: [1, 300, 6] = [x1, y1, x2, y2, confidence, class_id]
  // Coordinates are in model input space (1024×1024), scale back to original image size
  const output = results["output0"]!;
  const data = output.data as Float32Array;
  const numDetections = output.dims[1]!;
  const scaleX = origWidth / 1024;
  const scaleY = origHeight / 1024;

  const raw: Detection[] = [];
  for (let i = 0; i < numDetections; i++) {
    const confidence = data[i * 6 + 4]!;
    if (confidence < confidenceThreshold) continue;
    const labelId = Math.round(data[i * 6 + 5]!);
    raw.push({
      label: LABEL_MAP[labelId] ?? `class_${labelId}`,
      labelId,
      score: confidence,
      box: [data[i * 6]! * scaleX, data[i * 6 + 1]! * scaleY, data[i * 6 + 2]! * scaleX, data[i * 6 + 3]! * scaleY],
    });
  }

  const deduped = dedup(raw);
  const sorted = sortReadingOrder(deduped, origWidth);

  return { detections: sorted, inferenceMs, origWidth, origHeight };
}

/**
 * Run layout detection on a batch of page images in one ONNX call.
 * Significantly faster than calling detectLayout per page (SIMD batch efficiency).
 */
export async function detectLayoutBatch(
  session: ort.InferenceSession,
  pngBuffers: Buffer[],
  confidenceThreshold = 0.25,
): Promise<LayoutResult[]> {
  if (pngBuffers.length === 0) return [];

  const { batchTensor, origDims } = await preprocessBatchForLayout(pngBuffers);
  const N = pngBuffers.length;

  const t0 = performance.now();
  const results = await session.run({ images: batchTensor });
  const inferenceMs = performance.now() - t0;

  // YOLOv10 batch output: [N, 300, 6] = [x1, y1, x2, y2, confidence, class_id]
  const output = results["output0"]!;
  const data = output.data as Float32Array;
  const numDetections = output.dims[1]!;
  const batchResults: LayoutResult[] = [];

  for (let b = 0; b < N; b++) {
    const dims = origDims[b]!;
    const scaleX = dims.width / 1024;
    const scaleY = dims.height / 1024;
    const raw: Detection[] = [];
    const batchOffset = b * numDetections * 6;

    for (let i = 0; i < numDetections; i++) {
      const confidence = data[batchOffset + i * 6 + 4]!;
      if (confidence < confidenceThreshold) continue;
      const labelId = Math.round(data[batchOffset + i * 6 + 5]!);
      raw.push({
        label: LABEL_MAP[labelId] ?? `class_${labelId}`,
        labelId,
        score: confidence,
        box: [
          data[batchOffset + i * 6]! * scaleX,
          data[batchOffset + i * 6 + 1]! * scaleY,
          data[batchOffset + i * 6 + 2]! * scaleX,
          data[batchOffset + i * 6 + 3]! * scaleY,
        ],
      });
    }

    const deduped = dedup(raw);
    const sorted = sortReadingOrder(deduped, dims.width);
    batchResults.push({
      detections: sorted,
      inferenceMs: inferenceMs / N,
      origWidth: dims.width,
      origHeight: dims.height,
    });
  }

  return batchResults;
}
