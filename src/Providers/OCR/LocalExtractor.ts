/* eslint-disable @typescript-eslint/no-non-null-assertion -- bbox/detection access with validated indices */
/**
 * Hybrid PDF extraction — MuPDF text + ONNX layout detection (BabelDOC-aligned).
 *
 * Text extraction uses MuPDF structured text (correct dual-column reading order).
 * Layout detection (DocLayout-YOLO) is used ONLY for non-text regions:
 *   - Table → SLANet+ → Markdown
 *   - Picture → crop from rendered PNG
 *   - Caption → nearest-neighbor matching to tables/figures
 *
 * Pipeline per page:
 *   1. MuPDF structured text → text blocks with reading order (~5ms)
 *   2. Render PDF page → PNG (for layout detection + image extraction, ~60ms)
 *   3. Layout detection → table/figure/caption regions (~50ms DML)
 *   4. Exclude MuPDF blocks overlapping with table/figure detections
 *   5. Table regions → SLANet+ → Markdown (~100ms per table)
 *   6. Caption association + image extraction
 *   7. Combine text (MuPDF) + table + image regions
 *   8. PostProcessor (ParaSplit + TextAssembler)
 *
 * Zero Python dependency. Zero subprocess. Pure Node.js.
 */

import type { ContentRegion, TextLine } from "@/Types/Retrieval";
import type { OcrAdapter } from "./types";
import { getLayoutSession, getSlanetSession, getTatrSession } from "@/Providers/OCR/OnnxSessionManager";
import { detectLayout, type Detection } from "./LayoutDetector";
import { recognizeTableSlanet } from "./SlanetTableRecognizer";
import { recognizeTableTatr } from "./TatrTableRecognizer";
import { postProcessLocalRegions } from "./PostProcessor";
import {
  extractStructuredPage,
  getPageCount,
  type StructuredBlock,
  type StructuredPage,
} from "@/Providers/OCR/PdfTextExtractor";
import { PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";
import { getRenderPool, type PageRenderResult } from "@/Providers/OCR/PdfRenderPool";
import type { BBox } from "@/Providers/OCR/ImagePreprocess";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { log } from "@/Lib/Logger";

// ── Detection → ContentRegion Mapping ───────────────────────

/** DocLayout-YOLO label → content type mapping */
function detectionToContentType(label: string): ContentRegion["type"] | null {
  switch (label) {
    case "Text":
    case "Formula":
    case "Title":
      return "text";
    case "Table":
      return "table";
    case "Figure":
      return "image";
    // Caption/footnote/abandon handled separately, not mapped to content type
    case "Figure-caption":
    case "Table-caption":
    case "Table-footnote":
    case "Formula-caption":
    case "Abandon":
      return null;
    default:
      return null;
  }
}

// ── Main API ────────────────────────────────────────────────

export interface LocalDoclingConfig {
  confidenceThreshold?: number;
  enableTableRecognition?: boolean;
  /** Table structure recognizer: "slanet" (7MB, fast) or "tatr" (113MB, better accuracy). */
  tableRecognizer?: "slanet" | "tatr";
  /** Skip image extraction (sharp crop) — saves CPU + disk I/O. */
  skipImages?: boolean;
}

export const adapter: OcrAdapter<"local_docling"> = {
  parse(config, pdfPath, options) {
    return extractWithLocalDocling(pdfPath, {
      confidenceThreshold: config.confidenceThreshold,
      enableTableRecognition: config.enableTableRecognition,
      tableRecognizer: config.tableRecognizer,
      skipImages: options?.skipImages,
    });
  },
};

/**
 * Extract content from a born-digital PDF using local ONNX models.
 * Returns ContentRegion[] compatible with the existing ingestion pipeline.
 *
 * @throws Error if the PDF appears to be a scan (< 100 chars/page average)
 */
/**
 * Match text lines to a bounding box (image coords → PDF coords).
 * Returns per-line text + bbox (in image coordinate space) for downstream paragraph merging.
 */
function matchTextLinesInBox(textLines: PageRenderResult["textLines"], imageBox: BBox): TextLine[] {
  const z = PDF_RENDER_ZOOM;
  const pdfBox = { x1: imageBox.x1 / z, y1: imageBox.y1 / z, x2: imageBox.x2 / z, y2: imageBox.y2 / z };
  const matched: PageRenderResult["textLines"] = [];
  for (const line of textLines) {
    const lineRight = line.x + line.w;
    const lineBottom = line.y + line.h;
    if (line.x < pdfBox.x2 && lineRight > pdfBox.x1 && line.y < pdfBox.y2 && lineBottom > pdfBox.y1) {
      matched.push(line);
    }
  }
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

/**
 * Remove overlapping detections — ported from MinerU boxbase.py.
 * When two detections overlap significantly (>60% of smaller box area),
 * keep the one with higher confidence. Containment (small inside large) also removed.
 */
function removeOverlappingDetections(detections: Detection[]): Detection[] {
  const OVERLAP_THRESHOLD = 0.6;
  const toRemove = new Set<number>();

  for (let i = 0; i < detections.length; i++) {
    if (toRemove.has(i)) continue;
    for (let j = i + 1; j < detections.length; j++) {
      if (toRemove.has(j)) continue;

      const a = detections[i]!.box;
      const b = detections[j]!.box;

      // Intersection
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
        // Remove the one with lower confidence; if equal, remove the smaller one
        if (detections[i]!.score < detections[j]!.score) {
          toRemove.add(i);
        } else if (detections[i]!.score > detections[j]!.score) {
          toRemove.add(j);
        } else {
          toRemove.add(areaA <= areaB ? i : j);
        }
      }
    }
  }

  return detections.filter((_, idx) => !toRemove.has(idx));
}

/**
 * Merge adjacent Picture detections that likely belong to the same figure.
 * Fixes: chemical structures split into fragments, multi-panel figures detected as separate images.
 */
function mergePictureDetections(detections: Detection[]): Detection[] {
  const pictures: Detection[] = [];
  const others: Detection[] = [];
  for (const d of detections) {
    if (d.label === "Figure") pictures.push(d);
    else others.push(d);
  }
  if (pictures.length <= 1) return detections;

  // Sort by y then x
  pictures.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);

  const merged: Detection[] = [];
  let current = { ...pictures[0]!, box: [...pictures[0]!.box] as [number, number, number, number] };

  for (let i = 1; i < pictures.length; i++) {
    const next = pictures[i]!;
    const curH = current.box[3] - current.box[1];
    const nextH = next.box[3] - next.box[1];
    const maxH = Math.max(curH, nextH);

    // Vertical proximity: gap < 50% of max height
    const vertGap = next.box[1] - current.box[3];
    // Horizontal overlap > 30%
    const hOverlap = Math.min(current.box[2], next.box[2]) - Math.max(current.box[0], next.box[0]);
    const minW = Math.min(current.box[2] - current.box[0], next.box[2] - next.box[0]);

    if (vertGap < maxH * 0.5 && vertGap > -maxH * 0.5 && hOverlap > minW * 0.3) {
      // Merge: expand current bbox
      current.box[0] = Math.min(current.box[0], next.box[0]);
      current.box[1] = Math.min(current.box[1], next.box[1]);
      current.box[2] = Math.max(current.box[2], next.box[2]);
      current.box[3] = Math.max(current.box[3], next.box[3]);
      current.score = Math.max(current.score, next.score);
    } else {
      merged.push(current);
      current = { ...next, box: [...next.box] as [number, number, number, number] };
    }
  }
  merged.push(current);

  // Reconstruct detection list preserving original order: others + merged pictures
  return [...others, ...merged];
}

/** Flat text from matched lines (convenience wrapper) */
function matchTextInBox(textLines: PageRenderResult["textLines"], imageBox: BBox): string {
  return matchTextLinesInBox(textLines, imageBox)
    .map((l) => l.text)
    .join(" ");
}

// ── Rotated Table Handling ─────────────────────────────────

/**
 * Detect if text in a table region is rotated 90° (landscape table on portrait page).
 * Academic papers sometimes place wide tables sideways. MuPDF reports rotation=0,
 * but text line bboxes have w << h (tall, narrow lines instead of wide, short ones).
 */
function isTableRotated(textLines: PageRenderResult["textLines"], imageBox: BBox): boolean {
  const z = PDF_RENDER_ZOOM;
  const pdfBox = { x1: imageBox.x1 / z, y1: imageBox.y1 / z, x2: imageBox.x2 / z, y2: imageBox.y2 / z };

  let rotated = 0;
  let normal = 0;

  for (const line of textLines) {
    if (line.x + line.w <= pdfBox.x1 || line.x >= pdfBox.x2) continue;
    if (line.y + line.h <= pdfBox.y1 || line.y >= pdfBox.y2) continue;
    if (line.w < line.h * 0.5) rotated++;
    else normal++;
  }

  return rotated > normal && rotated >= 3;
}

/**
 * Crop a rotated table region, rotate 90° CW, and transform text coordinates.
 * Returns data ready to pass directly to SLANet/TATR recognizers.
 */
async function prepareRotatedTable(
  pngBuffer: Buffer,
  tableBox: BBox,
  textLines: PageRenderResult["textLines"],
  imgW: number,
  imgH: number,
): Promise<{
  pngBuffer: Buffer;
  tableBox: BBox;
  textLines: Array<{ text: string; x: number; y: number; w: number; h: number }>;
}> {
  const z = PDF_RENDER_ZOOM;

  // Crop table region + rotate 90° CW (page dimensions passed in to avoid redundant PNG decode)
  const left = Math.max(0, Math.round(tableBox.x1));
  const top = Math.max(0, Math.round(tableBox.y1));
  const width = Math.max(1, Math.min(Math.round(tableBox.x2) - left, imgW - left));
  const height = Math.max(1, Math.min(Math.round(tableBox.y2) - top, imgH - top));

  const rotatedPng = await sharp(pngBuffer).extract({ left, top, width, height }).rotate(90).png().toBuffer();

  // After 90° CW: crop (W×H) → rotated (H×W)
  const newTableBox: BBox = { x1: 0, y1: 0, x2: height, y2: width };

  // Transform text lines: filter to table region, rotate coords
  const pdfCrop = { x1: tableBox.x1 / z, y1: tableBox.y1 / z, x2: tableBox.x2 / z, y2: tableBox.y2 / z };
  const cropH = pdfCrop.y2 - pdfCrop.y1;

  const newTextLines: Array<{ text: string; x: number; y: number; w: number; h: number }> = [];
  for (const line of textLines) {
    if (line.x + line.w <= pdfCrop.x1 || line.x >= pdfCrop.x2) continue;
    if (line.y + line.h <= pdfCrop.y1 || line.y >= pdfCrop.y2) continue;

    const relX = line.x - pdfCrop.x1;
    const relY = line.y - pdfCrop.y1;

    // 90° CW: (x, y, w, h) → (cropH - y - h, x, h, w)
    newTextLines.push({
      text: line.text,
      x: cropH - relY - line.h,
      y: relX,
      w: line.h,
      h: line.w,
    });
  }

  return { pngBuffer: rotatedPng, tableBox: newTableBox, textLines: newTextLines };
}

// ── Image Extraction ────────────────────────────────────────

const MIN_IMAGE_DIM = 120; // pixels in 2x-zoomed image (was 80 — filters logos/icons)
const MIN_IMAGE_AREA = 30000; // ~170x180 in 2x coords
const MIN_ASPECT_RATIO = 0.15; // filter extreme aspect ratios (UI elements, thin bars)
const MAX_ASPECT_RATIO = 6.0;
const MIN_PAGE_AREA_RATIO = 0.02; // image must be > 2% of page area

/**
 * Crop a detected Picture region from the page PNG and save to media dir.
 * Filters out: small images, extreme aspect ratios, tiny page-area fraction.
 * Returns the saved file path or null if filtered.
 */
async function extractImage(
  pngBuffer: Buffer,
  box: BBox,
  contentHash: string,
  pageNum: number,
  imgIdx: number,
  imgW: number,
  imgH: number,
): Promise<string | null> {
  const w = Math.round(box.x2 - box.x1);
  const h = Math.round(box.y2 - box.y1);

  // Filter small images
  if (w < MIN_IMAGE_DIM || h < MIN_IMAGE_DIM || w * h < MIN_IMAGE_AREA) return null;

  // Filter extreme aspect ratios (logos, thin UI bars)
  const aspect = w / h;
  if (aspect < MIN_ASPECT_RATIO || aspect > MAX_ASPECT_RATIO) return null;

  const mediaDir = join(process.cwd(), "data", "media", contentHash);
  if (!existsSync(mediaDir)) mkdirSync(mediaDir, { recursive: true });

  // Filter tiny images relative to page
  if (w * h < imgW * imgH * MIN_PAGE_AREA_RATIO) return null;

  const left = Math.max(0, Math.min(Math.round(box.x1), imgW - 1));
  const top = Math.max(0, Math.min(Math.round(box.y1), imgH - 1));
  const cropW = Math.max(1, Math.min(w, imgW - left));
  const cropH = Math.max(1, Math.min(h, imgH - top));

  const hash = createHash("md5").update(`${pageNum}-${left}-${top}-${cropW}-${cropH}`).digest("hex").slice(0, 12);
  const filename = `page${pageNum}_img${imgIdx}_${hash}.png`;
  const filePath = join(mediaDir, filename);

  await sharp(pngBuffer).extract({ left, top, width: cropW, height: cropH }).png().toFile(filePath);

  return filePath;
}

// ── Cross-Page Table Merging ───────────────────────────────

/**
 * Detect and merge tables that span across page boundaries.
 * Heuristic: if page N ends with a table and page N+1 starts with a table,
 * and they have the same column count, merge them.
 */
function mergeCrossPageTables(regions: ContentRegion[]): ContentRegion[] {
  if (regions.length < 2) return regions;

  const toRemove = new Set<number>();

  for (let i = 0; i < regions.length - 1; i++) {
    if (toRemove.has(i)) continue;
    const curr = regions[i]!;
    const next = regions[i + 1]!;

    if (curr.type !== "table" || next.type !== "table") continue;
    if (next.pageNum !== curr.pageNum + 1) continue;

    // Check if curr is the last region on its page
    const laterOnSamePage = regions
      .slice(i + 1)
      .some((r) => r.pageNum === curr.pageNum && r.type === "text" && r.content.length > 50);
    if (laterOnSamePage) continue;

    // Check if next is the first content region on its page
    const earlierOnNextPage = regions.slice(0, i + 1).some((r) => r.pageNum === next.pageNum);
    if (earlierOnNextPage) continue;

    // Width match (MinerU: bbox width difference < 10%)
    const currWidth = curr.bbox.x2 - curr.bbox.x1;
    const nextWidth = next.bbox.x2 - next.bbox.x1;
    if (currWidth > 0 && nextWidth > 0 && Math.abs(currWidth - nextWidth) / Math.min(currWidth, nextWidth) >= 0.15)
      continue;

    // Column count match
    const currCols = countTableCols(curr.content);
    const nextCols = countTableCols(next.content);
    if (currCols !== nextCols || currCols === 0) continue;

    // Check for continuation marker in next table's caption (续/continued)
    const CONTINUATION_RE = /续|continued|cont['.]?d?\b/i;
    const hasContinuation = next.caption != null && CONTINUATION_RE.test(next.caption);

    // Detect repeated header: if next table's first data row matches curr's header
    const currHeader = getTableHeader(curr.content);
    const nextHeader = getTableHeader(next.content);
    const headerRepeated = currHeader.length > 0 && currHeader === nextHeader;

    // Merge: append next's data rows to curr
    const nextRows = next.content.split("\n").filter((l) => l.startsWith("|") && !l.includes("---"));
    // Skip repeated header row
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

/** Extract first data row (header) of a markdown table, normalized for comparison */
function getTableHeader(markdown: string): string {
  const firstRow = markdown.split("\n").find((l) => l.startsWith("|") && !l.includes("---"));
  return firstRow != null ? firstRow.replace(/\s+/g, " ").trim().toLowerCase() : "";
}

// ── Main API ──

export async function extractWithLocalDocling(pdfPath: string, config?: LocalDoclingConfig): Promise<ContentRegion[]> {
  const threshold = config?.confidenceThreshold ?? 0.25;
  const enableTables = config?.enableTableRecognition ?? true;
  const tableRecognizer = config?.tableRecognizer ?? "slanet";
  const skipImages = config?.skipImages ?? false;
  const PREFETCH = 3;

  const layoutSession = await getLayoutSession();
  const absPath = join(process.cwd(), pdfPath).replace(/\\/g, "/");
  const pool = getRenderPool();

  // Content hash for image directory
  const pdfBasename = pdfPath.split("/").pop()?.split("\\").pop()?.replace(".pdf", "") ?? "unknown";
  const contentHash = pdfBasename.length === 64 ? pdfBasename : createHash("md5").update(absPath).digest("hex");

  // ── Extract all structured pages once (preflight + font analysis + main loop) ──
  const realPageCount = getPageCount(absPath);
  if (realPageCount === 0) throw new Error("PDF has 0 pages");
  const structuredPages: StructuredPage[] = [];
  for (let p = 0; p < realPageCount; p++) {
    structuredPages.push(extractStructuredPage(absPath, p));
  }

  // ── Quality preflight: check first 3 pages for text ──
  const samplePages = Math.min(3, realPageCount);
  let sampleChars = 0;
  for (let p = 0; p < samplePages; p++) sampleChars += structuredPages[p]!.totalChars;
  const sampleAvgChars = sampleChars / samplePages;
  if (sampleAvgChars < 300) {
    throw new Error(
      `PDF appears to be scanned or low-quality (sample avg ${sampleAvgChars.toFixed(0)} chars/page, need ≥500). Use OCR API instead.`,
    );
  }

  // ── Pre-render pages for layout detection + image extraction ──
  const renderPromises: Promise<PageRenderResult>[] = [];
  for (let p = 0; p < Math.min(realPageCount, PREFETCH); p++) {
    renderPromises.push(pool.renderPage(absPath, p));
  }

  // ── Compute body font size from first 5 pages ──
  const allFontSizes: number[] = [];
  for (let p = 0; p < Math.min(5, realPageCount); p++) {
    for (const block of structuredPages[p]!.blocks) {
      for (const line of block.lines) {
        if (line.font != null) allFontSizes.push(Math.round(line.font.size * 2) / 2);
      }
    }
  }
  const medianBodySize = computeModeFontSize(allFontSizes);

  const allRegions: ContentRegion[] = [];

  // Pre-acquire table recognizer session once (avoids per-table await overhead)
  const tableSession = enableTables
    ? tableRecognizer === "tatr"
      ? await getTatrSession()
      : await getSlanetSession()
    : null;

  for (let pageNum = 0; pageNum < realPageCount; pageNum++) {
    if (pageNum + PREFETCH < realPageCount) {
      renderPromises.push(pool.renderPage(absPath, pageNum + PREFETCH));
    }

    // ── Phase 1: MuPDF structured text (correct reading order) ──
    const structuredPage = structuredPages[pageNum]!;

    // ── Phase 2: Layout detection (for table/figure/caption only) ──
    const pageData = await renderPromises[pageNum]!;
    const { detections } = await detectLayout(layoutSession, pageData.pngBuffer, threshold);
    const deoverlapped = removeOverlappingDetections(detections);
    const mergedDetections = mergePictureDetections(deoverlapped);

    // Separate detections by role
    const nonTextDets: Detection[] = []; // table, figure
    const captionDets: Detection[] = []; // figure_caption, table_caption, table_footnote, formula_caption
    const abandonDets: Detection[] = []; // page headers/footers
    for (const det of mergedDetections) {
      const ct = detectionToContentType(det.label);
      if (ct === "table" || ct === "image") nonTextDets.push(det);
      if (
        det.label === "Figure-caption" ||
        det.label === "Table-caption" ||
        det.label === "Table-footnote" ||
        det.label === "Formula-caption"
      ) {
        captionDets.push(det);
      }
      if (det.label === "Abandon") abandonDets.push(det);
    }

    // ── Phase 3: Caption extraction (DocLayout-YOLO gives typed captions directly) ──
    // Match each caption detection to its nearest figure/table by vertical proximity
    const captionMap = new Map<Detection, string>();
    for (const capDet of captionDets) {
      const capText = matchTextInBox(pageData.textLines, {
        x1: capDet.box[0],
        y1: capDet.box[1],
        x2: capDet.box[2],
        y2: capDet.box[3],
      });
      if (capText.trim().length === 0) continue;

      // Find the nearest figure/table detection for this caption
      const targetLabel = capDet.label.startsWith("Table") ? "Table" : "Figure";
      let bestDist = Infinity;
      let bestTarget: Detection | null = null;
      for (const target of nonTextDets) {
        if (detectionToContentType(target.label) !== (targetLabel === "Table" ? "table" : "image")) continue;
        // Horizontal overlap check: caption must overlap ≥30% with target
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

    // ── Phase 4: Exclude MuPDF blocks that overlap with table/figure/caption/abandon ──
    const zoom = PDF_RENDER_ZOOM;
    const excludeBoxesPdf: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (const det of [...nonTextDets, ...captionDets, ...abandonDets]) {
      excludeBoxesPdf.push({
        x1: det.box[0] / zoom,
        y1: det.box[1] / zoom,
        x2: det.box[2] / zoom,
        y2: det.box[3] / zoom,
      });
    }

    const textBlocks = structuredPage.blocks.filter((block) => {
      if (block.lines.length === 0) return false;
      const totalChars = block.lines.reduce((s, l) => s + l.text.length, 0);
      if (totalChars < 3) return false;
      return !excludeBoxesPdf.some((exc) => bboxOverlapRatio(block.bbox, exc) > 0.5);
    });

    // ── Phase 5: Convert MuPDF blocks to text ContentRegions ──
    for (const block of textBlocks) {
      const lines: TextLine[] = block.lines.map((l) => ({
        text: l.text,
        bbox: l.bbox,
        font: l.font,
      }));
      const content = block.lines.map((l) => l.text).join("\n");
      const layoutLabel = detectFontLayoutLabel(block, medianBodySize);

      allRegions.push({
        type: "text",
        pageNum: pageNum + 1,
        content,
        caption: layoutLabel === "Title" || layoutLabel === "Section-header" ? content.slice(0, 200) : null,
        imagePath: null,
        bbox: block.bbox,
        layoutLabel,
        lines,
      });
    }

    // ── Phase 6: Handle table/figure detections ──
    let imgIdx = 0;
    for (const det of nonTextDets) {
      const ct = detectionToContentType(det.label);
      if (ct === "table" && enableTables) {
        const tableBox: BBox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };
        let tableMarkdown = "";
        try {
          const rotated = isTableRotated(pageData.textLines, tableBox);
          const prep = rotated
            ? await prepareRotatedTable(
                pageData.pngBuffer,
                tableBox,
                pageData.textLines,
                pageData.width,
                pageData.height,
              )
            : null;
          const imgBuf = prep?.pngBuffer ?? pageData.pngBuffer;
          const tBox = prep?.tableBox ?? tableBox;
          const tLines = prep?.textLines ?? pageData.textLines;

          if (tableRecognizer === "tatr") {
            tableMarkdown = await recognizeTableTatr(tableSession!, imgBuf, tBox, tLines);
          } else {
            tableMarkdown = await recognizeTableSlanet(tableSession!, imgBuf, tBox, tLines);
          }
        } catch (err) {
          log.warn(
            { module: "LocalExtractor" },
            `Table recognition failed on p${pageNum}: ${(err as Error).message?.slice(0, 100)}`,
          );
        }

        const detBbox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };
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
          // SLANet failed or returned non-table output → fall back to raw text from the region
          const rawText = matchTextInBox(pageData.textLines, tableBox);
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
      } else if (ct === "image") {
        // ── Phase 7: Handle figure detections (crop PNG) ──
        const caption = captionMap.get(det) ?? null;
        if (skipImages) {
          // Skip sharp crop — emit caption-only region
          if (caption != null && caption.length > 0) {
            allRegions.push({
              type: "image",
              pageNum: pageNum + 1,
              content: caption,
              caption,
              imagePath: null,
              bbox: { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] },
              layoutLabel: det.label,
              lines: [],
            });
          }
        } else {
          const imgPath = await extractImage(
            pageData.pngBuffer,
            { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] },
            contentHash,
            pageNum,
            imgIdx++,
            pageData.width,
            pageData.height,
          );
          if (imgPath != null) {
            allRegions.push({
              type: "image",
              pageNum: pageNum + 1,
              content: caption ?? "",
              caption,
              imagePath: imgPath,
              bbox: { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] },
              layoutLabel: det.label,
              lines: [],
            });
          }
        }
      }
    }
  }

  // Post-process: cross-page table merging → ParaSplit → text assembly → filtering
  const merged = mergeCrossPageTables(allRegions);
  const pageWidth = structuredPages[0]?.pageSize.width ?? 595;
  return postProcessLocalRegions(merged, realPageCount, pageWidth);
}

// ── Helpers for hybrid extraction ──────────────────────────

/** Compute overlap ratio: intersection area / area of box A */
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

/**
 * Compute body text font size from collected samples.
 *
 * Simple mode() fails when footnotes/references outnumber body text (their small font
 * becomes the mode, causing all body text to be misclassified as headings).
 *
 * Strategy: find the largest font size that appears in ≥15% of lines. Body text is
 * always the largest high-frequency size (footnotes are smaller, titles are rare).
 */
function computeModeFontSize(sizes: number[]): number {
  if (sizes.length === 0) return 10;
  const freq = new Map<number, number>();
  for (const s of sizes) freq.set(s, (freq.get(s) ?? 0) + 1);

  const threshold = sizes.length * 0.15;
  let bodySize = 10;
  for (const [s, c] of freq) {
    if (c >= threshold && s > bodySize) bodySize = s;
  }

  // Fallback: if no size meets threshold, use simple mode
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

/**
 * Detect layout label from font characteristics.
 * Only used for MuPDF text blocks (not covered by DocLayout-YOLO).
 * YOLO handles: Abandon (page headers), Figure-caption, Table-caption, Formula.
 * Font-based detection handles: Title, Section-header (for ParaSplit group breaking).
 */
function detectFontLayoutLabel(block: StructuredBlock, medianBodySize: number): string {
  if (block.lines.length === 0) return "Text";
  const firstLine = block.lines[0]!;
  const fontSize = firstLine.font?.size ?? medianBodySize;
  const fontWeight = firstLine.font?.weight ?? "normal";
  const totalChars = block.lines.reduce((s, l) => s + l.text.length, 0);

  // Title: significantly larger font
  if (fontSize > medianBodySize * 1.6 && block.lines.length <= 4) return "Title";

  // Section header: larger font, OR bold with at least body-size font (excludes bold footnotes/references)
  if (
    (fontSize > medianBodySize * HEADING_SIZE_RATIO || (fontWeight === "bold" && fontSize >= medianBodySize)) &&
    block.lines.length <= 3 &&
    totalChars < 200
  )
    return "Section-header";

  return "Text";
}
