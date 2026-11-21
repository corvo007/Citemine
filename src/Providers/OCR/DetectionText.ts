/* eslint-disable @typescript-eslint/no-non-null-assertion -- bbox/detection access with validated indices */
/** Reading the text inside layout detections: line matching, overlap removal, rotated tables and table Markdown. */

import type { BBox, TextLine } from "@/Types/Retrieval";
import type { NativeDetection, NativeBBox, NativeTextLine } from "@citemine/docext";
import { docext } from "@/Lib/Native/Docext";
import { reconstructTable } from "@/Providers/OCR/TableStructure";
import { mergeContinuedTables } from "@/Providers/OCR/TableContinuation";
import { type StageRecorder } from "@/Lib/Pipeline/StageTimings";
import { PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";
import { log } from "@/Lib/Logger";

// ── Y-sorted spatial index for text line matching ────────────

export class TextLineIndex {
  private sorted: NativeTextLine[];
  private maximumBottom: number[];
  constructor(lines: NativeTextLine[]) {
    this.sorted = [...lines].sort((a, b) => a.y - b.y);
    let bottom = -Infinity;
    this.maximumBottom = this.sorted.map((line) => (bottom = Math.max(bottom, line.y + line.h)));
  }

  linesInPdfBox(box: { x1: number; y1: number; x2: number; y2: number }): NativeTextLine[] {
    const lines = this.sorted;
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.maximumBottom[mid]! <= box.y1) lo = mid + 1;
      else hi = mid;
    }
    const result: NativeTextLine[] = [];
    for (let i = lo; i < lines.length && lines[i]!.y < box.y2; i++) {
      const l = lines[i]!;
      if (l.y + l.h > box.y1 && l.x < box.x2 && l.x + l.w > box.x1) result.push(l);
    }
    return result;
  }
}

// ── Text matching helpers ─────────────────────────────────────

export function matchTextLinesInBox(index: TextLineIndex, imageBox: BBox): TextLine[] {
  const z = PDF_RENDER_ZOOM;
  const pdfBox = { x1: imageBox.x1 / z, y1: imageBox.y1 / z, x2: imageBox.x2 / z, y2: imageBox.y2 / z };
  const matched = index.linesInPdfBox(pdfBox);
  matched.sort((a, b) => {
    const dy = a.y - b.y;
    if (Math.abs(dy) > 3) return dy;
    return a.x - b.x;
  });
  return matched.map((m) => ({
    text: m.text,
    bbox: { x1: m.x * z, y1: m.y * z, x2: (m.x + m.w) * z, y2: (m.y + m.h) * z },
    font:
      m.font != null
        ? { name: m.font.name, family: m.font.family, size: m.font.size, weight: m.font.weight, style: m.font.style }
        : undefined,
  }));
}

export function matchTextInBox(index: TextLineIndex, imageBox: BBox): string {
  return matchTextLinesInBox(index, imageBox)
    .map((l) => l.text)
    .join(" ");
}

// ── Detection overlap removal ─────────────────────────────────

export function removeOverlappingDetections(detections: NativeDetection[]): NativeDetection[] {
  const OVERLAP_THRESHOLD = 0.6;
  const toRemove = new Set<number>();

  for (let i = 0; i < detections.length; i++) {
    if (toRemove.has(i)) continue;
    for (let j = i + 1; j < detections.length; j++) {
      if (toRemove.has(j)) continue;

      const a = detections[i]!.box;
      const b = detections[j]!.box;

      const xLeft = Math.max(a[0], b[0]);
      const yTop = Math.max(a[1], b[1]);
      const xRight = Math.min(a[2], b[2]);
      const yBottom = Math.min(a[3], b[3]);

      if (xRight <= xLeft || yBottom <= yTop) continue;

      const interArea = (xRight - xLeft) * (yBottom - yTop);
      const areaA = (a[2] - a[0]) * (a[3] - a[1]);
      const areaB = (b[2] - b[0]) * (b[3] - b[1]);
      const minArea = Math.min(areaA, areaB);

      if (minArea <= 0) continue;
      if (interArea / minArea > OVERLAP_THRESHOLD) {
        if (detections[i]!.score < detections[j]!.score) toRemove.add(i);
        else if (detections[i]!.score > detections[j]!.score) toRemove.add(j);
        else toRemove.add(areaA <= areaB ? i : j);
      }
    }
  }

  return detections.filter((_, idx) => !toRemove.has(idx));
}

// ── Rotated Table Handling ─────────────────────────────────

export function detBoxToPdfBbox(box: [number, number, number, number]): BBox {
  const z = PDF_RENDER_ZOOM;
  return { x1: box[0] / z, y1: box[1] / z, x2: box[2] / z, y2: box[3] / z };
}

export function isTableRotated(index: TextLineIndex, imageBox: BBox): boolean {
  const z = PDF_RENDER_ZOOM;
  const pdfBox = { x1: imageBox.x1 / z, y1: imageBox.y1 / z, x2: imageBox.x2 / z, y2: imageBox.y2 / z };
  const lines = index.linesInPdfBox(pdfBox);

  let rotated = 0;
  let normal = 0;

  for (const line of lines) {
    // Short vertical numbers can have wide boxes; PDF writing direction is authoritative.
    if (line.direction.y < -Math.abs(line.direction.x)) rotated++;
    else normal++;
  }

  return rotated > normal && rotated >= 3;
}

export function prepareRotatedTable(
  rgbBuffer: Buffer,
  pageW: number,
  pageH: number,
  tableBox: BBox,
  textLines: NativeTextLine[],
): {
  rgbBuffer: Buffer;
  width: number;
  height: number;
  tableBox: BBox;
  textLines: NativeTextLine[];
  origin: { left: number; top: number };
} {
  const z = PDF_RENDER_ZOOM;
  const left = Math.max(0, Math.round(tableBox.x1));
  const top = Math.max(0, Math.round(tableBox.y1));
  const width = Math.max(1, Math.min(Math.round(tableBox.x2) - left, pageW - left));
  const height = Math.max(1, Math.min(Math.round(tableBox.y2) - top, pageH - top));

  const rotated = docext().cropRotateRgb(rgbBuffer, pageW, pageH, left, top, left + width, top + height, 90);
  const newTableBox: BBox = { x1: 0, y1: 0, x2: height, y2: width };

  const pdfCrop = { x1: left / z, y1: top / z, x2: (left + width) / z, y2: (top + height) / z };
  const cropH = pdfCrop.y2 - pdfCrop.y1;

  const newTextLines: NativeTextLine[] = [];
  for (const line of textLines) {
    if (line.x + line.w <= pdfCrop.x1 || line.x >= pdfCrop.x2) continue;
    if (line.y + line.h <= pdfCrop.y1 || line.y >= pdfCrop.y2) continue;
    const relX = line.x - pdfCrop.x1;
    const relY = line.y - pdfCrop.y1;
    newTextLines.push({
      ...line,
      x: cropH - relY - line.h,
      y: relX,
      w: line.h,
      h: line.w,
      direction: { x: -line.direction.y, y: line.direction.x },
      chars: line.chars.map((char) => ({
        ...char,
        x: cropH - (char.y - pdfCrop.y1) - char.h,
        y: char.x - pdfCrop.x1,
        w: char.h,
        h: char.w,
        originX: cropH - (char.originY - pdfCrop.y1),
        originY: char.originX - pdfCrop.x1,
      })),
    });
  }

  return {
    rgbBuffer: rotated.rgbBuffer,
    width: rotated.width,
    height: rotated.height,
    tableBox: newTableBox,
    textLines: newTextLines,
    origin: { left, top },
  };
}

/** Where a page-pixel box lands in a rotated crop (90° clockwise: x' = height - y, y' = x). */
export function rotatedTableBox(
  prep: { width: number; height: number; origin: { left: number; top: number } },
  box: BBox,
): BBox {
  return {
    x1: Math.max(0, prep.width - (box.y2 - prep.origin.top)),
    y1: Math.max(0, box.x1 - prep.origin.left),
    x2: Math.min(prep.width, prep.width - (box.y1 - prep.origin.top)),
    y2: Math.min(prep.height, box.x2 - prep.origin.left),
  };
}

/** Whether two crops hand the recognizer the same pixels (the native side clamps and rounds the box). */
export function sameCrop(
  a: { width: number; height: number },
  boxA: BBox,
  b: { width: number; height: number },
  boxB: BBox,
): boolean {
  const edges = (img: { width: number; height: number }, box: BBox): number[] => [
    Math.floor(Math.min(Math.max(box.x1, 0), img.width)),
    Math.floor(Math.min(Math.max(box.y1, 0), img.height)),
    Math.ceil(Math.min(Math.max(box.x2, 0), img.width)),
    Math.ceil(Math.min(Math.max(box.y2, 0), img.height)),
  ];
  if (a.width !== b.width || a.height !== b.height) return false;
  const ea = edges(a, boxA);
  return edges(b, boxB).every((v, i) => v === ea[i]);
}

// ── Table Markdown Builder ──────────────────────────────────
export function buildMarkdownFromStructure(
  rows: NativeBBox[],
  cols: NativeBBox[],
  headers: NativeBBox[],
  spanningCells: NativeBBox[],
  textIndex: TextLineIndex,
  layoutBox: BBox,
  stages: StageRecorder,
): string {
  const result = stages.time("ocr:table_build", () =>
    reconstructTable(rows, cols, headers, spanningCells, textIndex, PDF_RENDER_ZOOM, layoutBox),
  );
  if (result.attempts.length > 1) {
    log.info({ module: "LocalExtractor", attempts: result.attempts }, "Table assignment repaired and revalidated");
  }
  return result.markdown;
}

export const mergeCrossPageTables = mergeContinuedTables;
