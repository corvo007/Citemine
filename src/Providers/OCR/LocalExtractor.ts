/* eslint-disable @typescript-eslint/no-non-null-assertion -- bbox/detection access with validated indices */
/**
 * Hybrid PDF extraction — MuPDF text + native addon layout/table detection.
 *
 * Layout: PP-DocLayoutV3 (25 classes, ORT+DML) via native addon
 * Table:  TATR (NCNN+Vulkan) via native addon
 * Text:   MuPDF structured text (correct dual-column reading order)
 *
 * Pipeline per page:
 *   1. MuPDF structured text → text blocks with reading order (~5ms)
 *   2. Render PDF page → PNG → raw RGB
 *   3. PPV3 layout detection → 25-class regions (~75ms DML)
 *   4. Exclude MuPDF blocks overlapping with table/figure/header/footer
 *   5. Assign PPV3 labels to surviving MuPDF blocks
 *   6. Table regions → TATR (NCNN) → row/col grid → Markdown (~50ms Vulkan)
 *   7. Caption association + image extraction
 *   8. PostProcessor (ParaSplit + TextAssembler)
 */

import type { ContentRegion, TextLine } from "@/Types/Retrieval";
import type { OcrAdapter } from "./types";
import {
  init as initDocext,
  detectLayout as nativeDetectLayout,
  detectTableFromPage as nativeDetectTableFromPage,
  cropRotateRgb as nativeCropRotateRgb,
  extractImages as nativeExtractImages,
  getPageCount as nativeGetPageCount,
  extractPage as nativeExtractPage,
  type NativeDetection,
  type NativeBBox,
  type NativePageData,
  type NativeTextLine,
  type NativeBlock,
} from "@citemine/docext";
import { postProcessLocalRegions } from "./PostProcessor";
import { PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";
import { DATA_DIR } from "@/DB/Client";
import { createHash } from "node:crypto";
import { join, resolve, basename } from "node:path";
import { resolveResource } from "@/Lib/Paths";
import { mkdirSync } from "node:fs";
import { log } from "@/Lib/Logger";

// ── BBox type (inlined — no longer depends on ImagePreprocess) ──

interface BBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

// ── PPV3 Label Classification ─────────────────────────────────

const EXCLUDE_LABELS = new Set([
  "header",
  "footer",
  "number",
  "header_image",
  "footer_image",
  "seal",
  "formula_number",
]);

const CAPTION_LABELS = new Set(["figure_title"]);

const TABLE_LABEL = "table";

const IMAGE_LABELS = new Set(["image", "chart"]);

const PPV3_TO_LAYOUT_LABEL: Record<string, string> = {
  doc_title: "Title",
  paragraph_title: "Section-header",
  abstract: "Abstract",
  display_formula: "Formula",
  text: "Text",
  content: "Text",
  footnote: "Footnote",
  vision_footnote: "Footnote",
  reference: "Reference",
  reference_content: "Text",
  algorithm: "Text",
  aside_text: "Text",
  vertical_text: "Text",
  inline_formula: "Text",
};

function ppv3ToLayoutLabel(ppv3Label: string): string {
  return PPV3_TO_LAYOUT_LABEL[ppv3Label] ?? "Text";
}

// ── Main API ────────────────────────────────────────────────

export interface LocalDoclingConfig {
  confidenceThreshold?: number;
  enableTableRecognition?: boolean;
  skipImages?: boolean;
  signal?: AbortSignal;
}

export const adapter: OcrAdapter<"local_docling"> = {
  parse(config, pdfPath, options) {
    return extractWithLocalDocling(pdfPath, {
      confidenceThreshold: config.confidenceThreshold,
      enableTableRecognition: config.enableTableRecognition,
      skipImages: options?.skipImages,
      signal: options?.signal,
    });
  },
};

// ── Y-sorted spatial index for text line matching ────────────

class TextLineIndex {
  private sorted: NativeTextLine[];
  constructor(lines: NativeTextLine[]) {
    this.sorted = [...lines].sort((a, b) => a.y - b.y);
  }

  linesInPdfBox(box: { x1: number; y1: number; x2: number; y2: number }): NativeTextLine[] {
    const lines = this.sorted;
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid]!.y + lines[mid]!.h <= box.y1) lo = mid + 1;
      else hi = mid;
    }
    const result: NativeTextLine[] = [];
    for (let i = lo; i < lines.length && lines[i]!.y < box.y2; i++) {
      const l = lines[i]!;
      if (l.x < box.x2 && l.x + l.w > box.x1) result.push(l);
    }
    return result;
  }
}

// ── Text matching helpers ─────────────────────────────────────

function matchTextLinesInBox(index: TextLineIndex, imageBox: BBox): TextLine[] {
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

function matchTextInBox(index: TextLineIndex, imageBox: BBox): string {
  return matchTextLinesInBox(index, imageBox)
    .map((l) => l.text)
    .join(" ");
}

// ── Detection overlap removal ─────────────────────────────────

function removeOverlappingDetections(detections: NativeDetection[]): NativeDetection[] {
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

function detBoxToPdfBbox(box: [number, number, number, number]): BBox {
  const z = PDF_RENDER_ZOOM;
  return { x1: box[0] / z, y1: box[1] / z, x2: box[2] / z, y2: box[3] / z };
}

function isTableRotated(index: TextLineIndex, imageBox: BBox): boolean {
  const z = PDF_RENDER_ZOOM;
  const pdfBox = { x1: imageBox.x1 / z, y1: imageBox.y1 / z, x2: imageBox.x2 / z, y2: imageBox.y2 / z };
  const lines = index.linesInPdfBox(pdfBox);

  let rotated = 0;
  let normal = 0;

  for (const line of lines) {
    if (line.w < line.h * 0.5) rotated++;
    else normal++;
  }

  return rotated > normal && rotated >= 3;
}

function prepareRotatedTable(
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
  textLines: Array<{ text: string; x: number; y: number; w: number; h: number }>;
} {
  const z = PDF_RENDER_ZOOM;
  const left = Math.max(0, Math.round(tableBox.x1));
  const top = Math.max(0, Math.round(tableBox.y1));
  const width = Math.max(1, Math.min(Math.round(tableBox.x2) - left, pageW - left));
  const height = Math.max(1, Math.min(Math.round(tableBox.y2) - top, pageH - top));

  const rotated = nativeCropRotateRgb(rgbBuffer, pageW, pageH, left, top, left + width, top + height, 90);
  const newTableBox: BBox = { x1: 0, y1: 0, x2: height, y2: width };

  const pdfCrop = { x1: tableBox.x1 / z, y1: tableBox.y1 / z, x2: tableBox.x2 / z, y2: tableBox.y2 / z };
  const cropH = pdfCrop.y2 - pdfCrop.y1;

  const newTextLines: Array<{ text: string; x: number; y: number; w: number; h: number }> = [];
  for (const line of textLines) {
    if (line.x + line.w <= pdfCrop.x1 || line.x >= pdfCrop.x2) continue;
    if (line.y + line.h <= pdfCrop.y1 || line.y >= pdfCrop.y2) continue;
    const relX = line.x - pdfCrop.x1;
    const relY = line.y - pdfCrop.y1;
    newTextLines.push({ text: line.text, x: cropH - relY - line.h, y: relX, w: line.h, h: line.w });
  }

  return {
    rgbBuffer: rotated.rgbBuffer,
    width: rotated.width,
    height: rotated.height,
    tableBox: newTableBox,
    textLines: newTextLines,
  };
}

const MIN_IMAGE_DIM = 120;

// ── Table Markdown Builder ──────────────────────────────────

function buildMarkdownFromStructure(
  rows: NativeBBox[],
  cols: NativeBBox[],
  headers: NativeBBox[],
  spanningCells: NativeBBox[],
  textIndex: TextLineIndex,
): string {
  if (rows.length === 0 || cols.length === 0) return "";

  const zoom = PDF_RENDER_ZOOM;
  const numRows = rows.length;
  const numCols = cols.length;

  // Build cell grid — each cell gets text from its row×col intersection
  const grid: string[][] = [];
  for (let r = 0; r < numRows; r++) {
    const row: string[] = [];
    for (let c = 0; c < numCols; c++) {
      const pdfBox = {
        x1: cols[c]!.x1 / zoom,
        y1: rows[r]!.y1 / zoom,
        x2: cols[c]!.x2 / zoom,
        y2: rows[r]!.y2 / zoom,
      };

      const matched = textIndex.linesInPdfBox(pdfBox);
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

  // Handle spanning cells: merge content into the top-left cell, blank the rest
  for (const span of spanningCells) {
    const spanPdf = { x1: span.x1 / zoom, y1: span.y1 / zoom, x2: span.x2 / zoom, y2: span.y2 / zoom };
    let r0 = -1,
      r1 = -1,
      c0 = -1,
      c1 = -1;
    for (let r = 0; r < numRows; r++) {
      const ry = (rows[r]!.y1 + rows[r]!.y2) / (2 * zoom);
      if (ry >= spanPdf.y1 && ry <= spanPdf.y2) {
        if (r0 < 0) r0 = r;
        r1 = r;
      }
    }
    for (let c = 0; c < numCols; c++) {
      const cx = (cols[c]!.x1 + cols[c]!.x2) / (2 * zoom);
      if (cx >= spanPdf.x1 && cx <= spanPdf.x2) {
        if (c0 < 0) c0 = c;
        c1 = c;
      }
    }
    if (r0 < 0 || c0 < 0) continue;

    // Collect all text from the spanning region
    const spanText = textIndex.linesInPdfBox(spanPdf);
    spanText.sort((a, b) => {
      const dy = a.y - b.y;
      if (Math.abs(dy) > 2) return dy;
      return a.x - b.x;
    });
    const mergedContent = spanText
      .map((t) => t.text)
      .join(" ")
      .trim();

    // Fill every covered cell with the merged content (aids downstream projection)
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        grid[r]![c] = mergedContent;
      }
    }
  }

  // Determine header rows
  let headerRows = 0;
  if (headers.length > 0) {
    for (let r = 0; r < numRows; r++) {
      const rowMidY = (rows[r]!.y1 + rows[r]!.y2) / 2;
      if (headers.some((h) => rowMidY >= h.y1 && rowMidY <= h.y2)) {
        headerRows = r + 1;
      }
    }
  }
  if (headerRows === 0) headerRows = 1;

  const lines: string[] = [];
  for (let r = 0; r < grid.length; r++) {
    lines.push("| " + grid[r]!.join(" | ") + " |");
    if (r === headerRows - 1) {
      lines.push("| " + grid[r]!.map(() => "---").join(" | ") + " |");
    }
  }

  return lines.join("\n");
}

// ── Cross-Page Table Merging ───────────────────────────────

function mergeCrossPageTables(regions: ContentRegion[]): ContentRegion[] {
  if (regions.length < 2) return regions;

  const toRemove = new Set<number>();

  for (let i = 0; i < regions.length - 1; i++) {
    if (toRemove.has(i)) continue;
    const curr = regions[i]!;
    const next = regions[i + 1]!;

    if (curr.type !== "table" || next.type !== "table") continue;
    if (next.pageNum !== curr.pageNum + 1) continue;

    const laterOnSamePage = regions
      .slice(i + 1)
      .some((r) => r.pageNum === curr.pageNum && r.type === "text" && r.content.length > 50);
    if (laterOnSamePage) continue;

    const earlierOnNextPage = regions.slice(0, i + 1).some((r) => r.pageNum === next.pageNum);
    if (earlierOnNextPage) continue;

    const currWidth = curr.bbox.x2 - curr.bbox.x1;
    const nextWidth = next.bbox.x2 - next.bbox.x1;
    if (currWidth > 0 && nextWidth > 0 && Math.abs(currWidth - nextWidth) / Math.min(currWidth, nextWidth) >= 0.15)
      continue;

    const currCols = countTableCols(curr.content);
    const nextCols = countTableCols(next.content);
    if (currCols !== nextCols || currCols === 0) continue;

    const CONTINUATION_RE = /续|continued|cont['.]?d?\b/i;
    const hasContinuation = next.caption != null && CONTINUATION_RE.test(next.caption);

    const currHeader = getTableHeader(curr.content);
    const nextHeader = getTableHeader(next.content);
    const headerRepeated = currHeader.length > 0 && currHeader === nextHeader;

    const nextRows = next.content.split("\n").filter((l) => l.startsWith("|") && !l.includes("---"));
    const skipRows = headerRepeated ? 1 : 0;
    const dataRows = nextRows.slice(skipRows);
    if (dataRows.length === 0) continue;

    regions[i] = {
      ...curr,
      content: curr.content + "\n" + dataRows.join("\n"),
      bbox: {
        x1: Math.min(curr.bbox.x1, next.bbox.x1),
        y1: curr.bbox.y1,
        x2: Math.max(curr.bbox.x2, next.bbox.x2),
        y2: next.bbox.y2,
      },
      caption: curr.caption ?? (hasContinuation ? null : next.caption),
      lines: [...curr.lines, ...next.lines],
    };
    toRemove.add(i + 1);
  }

  return regions.filter((_, i) => !toRemove.has(i));
}

function countTableCols(markdown: string): number {
  const firstRow = markdown.split("\n").find((l) => l.startsWith("|") && !l.includes("---"));
  if (firstRow == null) return 0;
  return firstRow.split("|").length - 2;
}

function getTableHeader(markdown: string): string {
  const firstRow = markdown.split("\n").find((l) => l.startsWith("|") && !l.includes("---"));
  return firstRow != null ? firstRow.replace(/\s+/g, " ").trim().toLowerCase() : "";
}

// ── PPV3 label for MuPDF blocks ─────────────────────────────

interface ScaledDet {
  label: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function scaleDetsToPdf(dets: NativeDetection[], zoom: number): ScaledDet[] {
  return dets.map((d) => ({
    label: d.label,
    x1: d.box[0] / zoom,
    y1: d.box[1] / zoom,
    x2: d.box[2] / zoom,
    y2: d.box[3] / zoom,
  }));
}

function findPpv3LabelForBlock(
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

function resolveModelDir(): string {
  if (process.env["CITEMINE_MODELS_DIR"] != null) return process.env["CITEMINE_MODELS_DIR"];
  return resolveResource("models");
}

// ── Main Extraction ─────────────────────────────────────────

export async function extractWithLocalDocling(pdfPath: string, config?: LocalDoclingConfig): Promise<ContentRegion[]> {
  const threshold = config?.confidenceThreshold ?? 0.25;
  const enableTables = config?.enableTableRecognition ?? true;
  const skipImages = config?.skipImages ?? false;
  const signal = config?.signal;

  await initDocext({ modelDir: resolveModelDir() });

  const absPath = resolve(pdfPath).replace(/\\/g, "/");

  const pdfBasename = basename(pdfPath).replace(/\.pdf$/i, "");
  const contentHash = pdfBasename.length === 64 ? pdfBasename : createHash("md5").update(absPath).digest("hex");

  const realPageCount = nativeGetPageCount(absPath);
  if (realPageCount === 0) throw new Error("PDF has 0 pages");

  const pageCache = new Map<number, NativePageData>();
  function getPage(p: number): NativePageData {
    let pg = pageCache.get(p);
    if (pg == null) {
      pg = nativeExtractPage(absPath, p, PDF_RENDER_ZOOM);
      pageCache.set(p, pg);
    }
    return pg;
  }

  // ── Quality preflight on first 3 pages ──
  const samplePages = Math.min(3, realPageCount);

  let sampleChars = 0;
  let replacementChars = 0;
  const perPageChars: number[] = [];
  const preflightPages: NativePageData[] = [];
  for (let p = 0; p < samplePages; p++) preflightPages.push(getPage(p));
  for (const pg of preflightPages) {
    let pageChars = 0;
    for (const block of pg.blocks) {
      for (const line of block.lines) {
        pageChars += line.text.length;
        for (const ch of line.text) {
          if (ch === "�") replacementChars++;
        }
      }
    }
    sampleChars += pageChars;
    perPageChars.push(pageChars);
  }
  perPageChars.sort((a, b) => a - b);
  const medianChars = perPageChars[Math.floor(perPageChars.length / 2)] ?? 0;
  if (medianChars < 300) {
    throw new Error(
      `PDF appears to be scanned or low-quality (median ${medianChars} chars/page, need ≥300). Use OCR API instead.`,
    );
  }
  if (sampleChars > 0 && replacementChars / sampleChars > 0.02) {
    throw new Error(
      `PDF has ${((replacementChars / sampleChars) * 100).toFixed(1)}% replacement characters (U+FFFD). Use OCR API instead.`,
    );
  }

  // ── Compute body font size from first 5 pages ──
  const allFontSizes: number[] = [];
  for (let p = 0; p < Math.min(5, realPageCount); p++) {
    const pg = getPage(p);
    for (const block of pg.blocks) {
      for (const line of block.lines) {
        if (line.font != null) allFontSizes.push(Math.round(line.font.size * 2) / 2);
      }
    }
  }
  const medianBodySize = computeModeFontSize(allFontSizes);

  const allRegions: ContentRegion[] = [];
  let pageWidth = 595;

  for (let pageNum = 0; pageNum < realPageCount; pageNum++) {
    if (signal?.aborted) {
      const err = new Error("OCR aborted");
      err.name = "AbortError";
      throw err;
    }
    // ── Phase 1: Extract page (MuPDF C in addon — PNG + text in one call) ──
    const pageData = getPage(pageNum);
    if (pageNum > 0) pageCache.delete(pageNum - 1);
    if (pageNum === 0) pageWidth = pageData.pageWidth;

    const rawDetections = await nativeDetectLayout(pageData.rgbBuffer, pageData.width, pageData.height, threshold);
    const detections = removeOverlappingDetections(rawDetections);
    const textIndex = new TextLineIndex(pageData.textLines);

    // ── Phase 2: Classify detections by PPV3 label ──
    const excludeDets: NativeDetection[] = [];
    const tableDets: NativeDetection[] = [];
    const imageDets: NativeDetection[] = [];
    const captionDets: NativeDetection[] = [];
    const textDets: NativeDetection[] = [];

    for (const det of detections) {
      if (EXCLUDE_LABELS.has(det.label)) {
        excludeDets.push(det);
      } else if (det.label === TABLE_LABEL && det.score > 0.5) {
        tableDets.push(det);
      } else if (IMAGE_LABELS.has(det.label)) {
        imageDets.push(det);
      } else if (CAPTION_LABELS.has(det.label)) {
        captionDets.push(det);
      } else {
        if (PPV3_TO_LAYOUT_LABEL[det.label] == null) {
          log.warn({ module: "LocalExtractor" }, `Unknown PPV3 label: ${det.label}`);
        }
        textDets.push(det);
      }
    }

    // ── Phase 3: Caption matching ──
    const captionMap = new Map<NativeDetection, string>();
    for (const capDet of captionDets) {
      const capText = matchTextInBox(textIndex, {
        x1: capDet.box[0],
        y1: capDet.box[1],
        x2: capDet.box[2],
        y2: capDet.box[3],
      });
      if (capText.trim().length === 0) continue;

      let bestDist = Infinity;
      let bestTarget: NativeDetection | null = null;
      for (const target of [...tableDets, ...imageDets]) {
        const hOverlap = Math.min(capDet.box[2], target.box[2]) - Math.max(capDet.box[0], target.box[0]);
        const capWidth = capDet.box[2] - capDet.box[0];
        if (capWidth > 0 && hOverlap / capWidth < 0.3) continue;
        const dist = Math.abs((capDet.box[1] + capDet.box[3]) / 2 - (target.box[1] + target.box[3]) / 2);
        if (dist < bestDist) {
          bestDist = dist;
          bestTarget = target;
        }
      }
      if (bestTarget != null && bestDist < 500) {
        const existing = captionMap.get(bestTarget);
        captionMap.set(bestTarget, existing != null ? existing + " " + capText.trim() : capText.trim());
      }
    }

    // ── Phase 4: Pre-scale detections to PDF coords + exclude MuPDF blocks ──
    const zoom = PDF_RENDER_ZOOM;
    const excludeBoxesPdf = scaleDetsToPdf([...excludeDets, ...tableDets, ...imageDets, ...captionDets], zoom);
    const scaledTextDets = scaleDetsToPdf(textDets, zoom);

    const textBlocks = pageData.blocks.filter((block: NativeBlock) => {
      if (block.lines.length === 0) return false;
      const totalChars = block.lines.reduce((s, l) => s + l.text.length, 0);
      if (totalChars < 3) return false;
      return !excludeBoxesPdf.some((exc) => bboxOverlapRatio(block.bbox, exc) > 0.5);
    });

    // ── Phase 5: Convert MuPDF blocks to text ContentRegions with PPV3 labels ──
    for (const block of textBlocks) {
      const lines: TextLine[] = block.lines.map((l) => ({
        text: l.text,
        bbox: l.bbox,
        font: l.font,
      }));
      const content = block.lines.map((l) => l.text).join("\n");

      const ppv3Label = findPpv3LabelForBlock(block.bbox, scaledTextDets);
      const layoutLabel =
        ppv3Label != null ? ppv3ToLayoutLabel(ppv3Label) : detectFontLayoutLabel(block, medianBodySize);

      allRegions.push({
        type: "text",
        pageNum: pageNum + 1,
        content,
        caption:
          layoutLabel === "Title" || layoutLabel === "Section-header" || layoutLabel === "Abstract"
            ? content.slice(0, 200)
            : null,
        imagePath: null,
        bbox: block.bbox,
        layoutLabel,
        lines,
      });
    }

    // ── Phase 6: Table recognition via native addon TATR ──
    if (enableTables) {
      for (const det of tableDets) {
        const tableBox: BBox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };
        let tableMarkdown = "";
        try {
          const rotated = isTableRotated(textIndex, tableBox);

          if (rotated) {
            const prep = prepareRotatedTable(
              pageData.rgbBuffer,
              pageData.width,
              pageData.height,
              tableBox,
              pageData.textLines,
            );
            const result = await nativeDetectTableFromPage(
              prep.rgbBuffer,
              prep.width,
              prep.height,
              prep.tableBox.x1,
              prep.tableBox.y1,
              prep.tableBox.x2,
              prep.tableBox.y2,
            );
            tableMarkdown = buildMarkdownFromStructure(
              result.rows,
              result.cols,
              result.headers,
              result.spanningCells,
              new TextLineIndex(prep.textLines),
            );
          } else {
            const result = await nativeDetectTableFromPage(
              pageData.rgbBuffer,
              pageData.width,
              pageData.height,
              tableBox.x1,
              tableBox.y1,
              tableBox.x2,
              tableBox.y2,
            );
            tableMarkdown = buildMarkdownFromStructure(
              result.rows,
              result.cols,
              result.headers,
              result.spanningCells,
              textIndex,
            );
          }
        } catch (err) {
          log.warn(
            { module: "LocalExtractor" },
            `Table recognition failed on p${pageNum}: ${(err as Error).message?.slice(0, 100)}`,
          );
        }

        const detBbox = detBoxToPdfBbox(det.box);
        if (tableMarkdown.includes("|") && tableMarkdown.includes("---")) {
          allRegions.push({
            type: "table",
            pageNum: pageNum + 1,
            content: tableMarkdown,
            caption: captionMap.get(det) ?? null,
            imagePath: null,
            bbox: detBbox,
            layoutLabel: det.label,
            lines: [],
          });
        } else {
          const rawText = matchTextInBox(textIndex, tableBox);
          if (rawText.trim().length > 0) {
            allRegions.push({
              type: "text",
              pageNum: pageNum + 1,
              content: rawText,
              caption: captionMap.get(det) ?? null,
              imagePath: null,
              bbox: detBbox,
              layoutLabel: det.label,
              lines: [],
            });
          }
        }
      }
    }

    // ── Phase 7: Image extraction via MuPDF embedded images (not PPV3 detection) ──
    if (!skipImages) {
      const mediaDir = join(DATA_DIR, "media", contentHash);
      mkdirSync(mediaDir, { recursive: true });
      const images = nativeExtractImages(absPath, pageNum, mediaDir, contentHash, MIN_IMAGE_DIM, 85);
      for (const img of images) {
        // Match caption from PPV3 figure_title by proximity to image bbox
        let caption: string | null = null;
        for (const capDet of captionDets) {
          const capBox = {
            x1: capDet.box[0] / zoom,
            y1: capDet.box[1] / zoom,
            x2: capDet.box[2] / zoom,
            y2: capDet.box[3] / zoom,
          };
          const hOverlap = Math.min(img.bbox.x2, capBox.x2) - Math.max(img.bbox.x1, capBox.x1);
          const imgWidth = img.bbox.x2 - img.bbox.x1;
          if (imgWidth > 0 && hOverlap / imgWidth > 0.3) {
            const dist = Math.abs((img.bbox.y1 + img.bbox.y2) / 2 - (capBox.y1 + capBox.y2) / 2);
            if (dist < 200) {
              const capText = matchTextInBox(textIndex, {
                x1: capDet.box[0],
                y1: capDet.box[1],
                x2: capDet.box[2],
                y2: capDet.box[3],
              });
              if (capText.trim().length > 0) caption = capText.trim();
            }
          }
        }
        allRegions.push({
          type: "image",
          pageNum: pageNum + 1,
          content: caption ?? "",
          caption,
          imagePath: img.filePath,
          bbox: img.bbox,
          layoutLabel: "image",
          lines: [],
        });
      }
    }
  }

  const merged = mergeCrossPageTables(allRegions);
  return postProcessLocalRegions(merged, realPageCount, pageWidth);
}

// ── Helpers ──────────────────────────────────────────────────

function bboxOverlapRatio(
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

function computeModeFontSize(sizes: number[]): number {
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

function detectFontLayoutLabel(block: NativeBlock, medianBodySize: number): string {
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
