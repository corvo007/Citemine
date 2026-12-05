/* eslint-disable @typescript-eslint/no-non-null-assertion -- bbox/detection access with validated indices */
/** Layout labels for MuPDF text blocks: the PP-DocLayoutV3 detection a block falls in, or a font-size guess without one. */

import type { NativeDetection, NativeBlock } from "@citemine/docext";
import { boundsOfLines } from "./PdfTextGeometry";

// ── PPV3 Label Classification ─────────────────────────────────

export const EXCLUDE_LABELS = new Set([
  "header",
  "footer",
  "number",
  "header_image",
  "footer_image",
  "seal",
  "formula_number",
]);

export const CAPTION_LABELS = new Set(["figure_title"]);

export const TABLE_LABEL = "table";

export const IMAGE_LABELS = new Set(["image", "chart"]);

export const PPV3_TO_LAYOUT_LABEL: Record<string, string> = {
  doc_title: "Title",
  paragraph_title: "Section-header",
  abstract: "Abstract",
  display_formula: "Formula",
  text: "Text",
  content: "Text",
  footnote: "Footnote",
  vision_footnote: "Footnote",
  algorithm: "Text",
  vertical_text: "Text",
  inline_formula: "Text",
  figure_title: "Caption",
};

export function ppv3ToLayoutLabel(ppv3Label: string): string {
  return PPV3_TO_LAYOUT_LABEL[ppv3Label] ?? "Text";
}

// ── PPV3 label for MuPDF blocks ─────────────────────────────

interface ScaledDet {
  label: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function scaleDetsToPdf(dets: NativeDetection[], zoom: number): ScaledDet[] {
  return dets.map((d) => ({
    label: d.label,
    x1: d.box[0] / zoom,
    y1: d.box[1] / zoom,
    x2: d.box[2] / zoom,
    y2: d.box[3] / zoom,
  }));
}

export function findPpv3LabelForBlock(
  blockBbox: { x1: number; y1: number; x2: number; y2: number },
  scaledTextDets: ScaledDet[],
): string | null {
  let bestOverlap = 0;
  let bestLabel: string | null = null;

  for (const det of scaledTextDets) {
    const xLeft = Math.max(blockBbox.x1, det.x1);
    const yTop = Math.max(blockBbox.y1, det.y1);
    const xRight = Math.min(blockBbox.x2, det.x2);
    const yBottom = Math.min(blockBbox.y2, det.y2);
    if (xRight <= xLeft || yBottom <= yTop) continue;

    const inter = (xRight - xLeft) * (yBottom - yTop);
    const blockArea = (blockBbox.x2 - blockBbox.x1) * (blockBbox.y2 - blockBbox.y1);
    if (blockArea <= 0) continue;
    const ratio = inter / blockArea;
    if (ratio > bestOverlap) {
      bestOverlap = ratio;
      bestLabel = det.label;
    }
  }

  return bestOverlap > 0.3 ? bestLabel : null;
}

/** A heading's lines cut out of a MuPDF block, with the heading's label; null leaves the label to the block rule. */
export interface BlockPart {
  block: NativeBlock;
  label: string | null;
}

const HEADING_LAYOUT_LABELS = new Set(["Title", "Section-header"]);

/** Two lines side by side on one text line: their vertical centres closer than half the shorter one's height. */
function sameBand(a: NativeBlock["bbox"], b: NativeBlock["bbox"]): boolean {
  const centre = (box: NativeBlock["bbox"]) => (box.y1 + box.y2) / 2;
  return Math.abs(centre(a) - centre(b)) < Math.min(a.y2 - a.y1, b.y2 - b.y1) / 2;
}

/**
 * A MuPDF block cut where its lines enter or leave a heading the layout model detected. MuPDF groups a
 * heading with the paragraph after it when they share a font and spacing (Chinese papers, 12-05: "…打下坚实
 * 基础。1 仪器与试药BSA224S-CW 型…"), and the whole block then took the label covering most of it, so the
 * heading read as body text. A line belongs to the detection covering most of it. Only headings are cut out:
 * a heading takes the lines in its own detection and the lines in none beside them (a section number set in
 * a taller font: "1. 1" before "试剂与仪器"); the other lines MuPDF grouped stay together, each part then
 * labelled like a whole block.
 */
export function splitBlockAtHeadings(block: NativeBlock, scaledTextDets: ScaledDet[]): BlockPart[] {
  const heading = (det: ScaledDet | null) => det != null && HEADING_LAYOUT_LABELS.has(ppv3ToLayoutLabel(det.label));
  const beside = (line: NativeBlock["lines"][number], run: NativeBlock["lines"]) =>
    run.every((other) => sameBand(line.bbox, other.bbox));
  const runs: Array<{ lines: NativeBlock["lines"]; det: ScaledDet | null }> = [];
  for (const line of block.lines) {
    let det: ScaledDet | null = null;
    let best = 0.5;
    for (const candidate of scaledTextDets) {
      const share = bboxOverlapRatio(line.bbox, candidate);
      if (share > best) {
        best = share;
        det = candidate;
      }
    }
    const run = runs.at(-1);
    const joins =
      run != null &&
      (heading(run.det)
        ? det === run.det || (det == null && beside(line, run.lines))
        : !heading(det) || (run.det == null && beside(line, run.lines)));
    if (run == null || !joins) runs.push({ lines: [line], det });
    else {
      run.lines.push(line);
      if (heading(det)) run.det = det;
    }
  }
  if (runs.length <= 1) return [{ block, label: null }];
  return runs.map((run) => ({
    block: { lines: run.lines, bbox: boundsOfLines(run.lines) },
    label: heading(run.det) ? (run.det?.label ?? null) : null,
  }));
}

// ── Helpers ──────────────────────────────────────────────────

export function bboxOverlapRatio(
  a: { x1: number; y1: number; x2: number; y2: number },
  b: { x1: number; y1: number; x2: number; y2: number },
): number {
  const xLeft = Math.max(a.x1, b.x1);
  const yTop = Math.max(a.y1, b.y1);
  const xRight = Math.min(a.x2, b.x2);
  const yBottom = Math.min(a.y2, b.y2);
  if (xRight <= xLeft || yBottom <= yTop) return 0;
  const inter = (xRight - xLeft) * (yBottom - yTop);
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1);
  return areaA > 0 ? inter / areaA : 0;
}

export function computeModeFontSize(sizes: number[]): number {
  if (sizes.length === 0) return 10;
  const freq = new Map<number, number>();
  for (const s of sizes) freq.set(s, (freq.get(s) ?? 0) + 1);

  const threshold = sizes.length * 0.15;
  let bodySize = 10;
  for (const [s, c] of freq) {
    if (c >= threshold && s > bodySize) bodySize = s;
  }

  if (bodySize === 10 && !freq.has(10)) {
    let modeCount = 0;
    for (const [s, c] of freq) {
      if (c > modeCount) {
        bodySize = s;
        modeCount = c;
      }
    }
  }

  return bodySize;
}

const HEADING_SIZE_RATIO = 1.25;
const CJK_DOMINANT_RE = /[一-鿿぀-ゟ゠-ヿ가-힯]/;

function isCjkDominant(text: string): boolean {
  let cjk = 0;
  for (const ch of text) {
    if (CJK_DOMINANT_RE.test(ch)) cjk++;
  }
  return text.length > 0 && cjk / text.length > 0.3;
}

export function detectFontLayoutLabel(block: NativeBlock, medianBodySize: number): string {
  if (block.lines.length === 0) return "Text";
  const firstLine = block.lines[0]!;
  const fontSize = firstLine.font?.size ?? medianBodySize;
  const fontWeight = firstLine.font?.weight ?? "normal";
  const totalChars = block.lines.reduce((s, l) => s + l.text.length, 0);
  const blockText = block.lines.map((l) => l.text).join("");
  const cjk = isCjkDominant(blockText);

  if (fontSize > medianBodySize * 1.6 && block.lines.length <= 4) return "Title";

  if (cjk) {
    if (fontSize > medianBodySize * 1.5 && block.lines.length <= 3 && totalChars < 80) return "Section-header";
    return "Text";
  }

  if (
    (fontSize > medianBodySize * HEADING_SIZE_RATIO || (fontWeight === "bold" && fontSize >= medianBodySize)) &&
    block.lines.length <= 3 &&
    totalChars < 200
  )
    return "Section-header";

  return "Text";
}
