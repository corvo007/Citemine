/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * PDF rendering and text extraction using mupdf (Node.js N-API binding).
 * Zero Python dependency — replaces both PyMuPDF subprocess and pdfjs-dist.
 *
 * Caches per-document and per-page data to avoid repeated parsing.
 */

import * as mupdf from "mupdf";
import { readFileSync } from "node:fs";
import type { BBox } from "./ImagePreprocess";
import { PDF_RENDER_ZOOM } from "./PipelineConstants";

// ── Document cache ──────────────────────────────────────────

interface CachedDoc {
  doc: mupdf.PDFDocument;
  pageCount: number;
}

interface CachedPage {
  pngBuffer: Buffer;
  width: number; // image pixels (2x zoom)
  height: number;
  textLines: TextLine[];
}

interface FontInfo {
  name: string;
  family: string;
  size: number;
  weight: string;
  style: string;
}

interface TextLine {
  text: string;
  x: number; // PDF coords
  y: number;
  w: number;
  h: number;
  font?: FontInfo;
}

let cachedDoc: { path: string; data: CachedDoc } | null = null;
const pageCache = new Map<number, CachedPage>();

/** Open (or reuse) a PDF document. */
function getDoc(pdfPath: string): CachedDoc {
  if (cachedDoc != null && cachedDoc.path === pdfPath) return cachedDoc.data;
  // Close previous
  clearDocCache();
  const buf = readFileSync(pdfPath);
  const doc = mupdf.Document.openDocument(buf, "application/pdf") as mupdf.PDFDocument;
  const pageCount = doc.countPages();
  cachedDoc = { path: pdfPath, data: { doc, pageCount } };
  return cachedDoc.data;
}

/** Get page data (render + text), cached per page. */
function getPage(pdfPath: string, pageNum: number): CachedPage {
  const cached = pageCache.get(pageNum);
  if (cached != null) return cached;

  const { doc } = getDoc(pdfPath);
  const page = doc.loadPage(pageNum);

  // Render to PNG
  const pixmap = page.toPixmap(
    mupdf.Matrix.scale(PDF_RENDER_ZOOM, PDF_RENDER_ZOOM),
    mupdf.ColorSpace.DeviceRGB,
    false,
    true,
  );
  const pngBuffer = Buffer.from(pixmap.asPNG());
  const width = pixmap.getWidth();
  const height = pixmap.getHeight();

  // Extract text lines with positions
  const stext = page.toStructuredText("preserve-whitespace");
  const raw: unknown = JSON.parse(stext.asJSON());
  const json = raw as {
    blocks: Array<{
      type: string;
      lines?: Array<{
        bbox: { x: number; y: number; w: number; h: number };
        text?: string;
        font?: { name: string; family: string; size: number; weight: string; style: string };
      }>;
    }>;
  };
  // Note: mupdf structured text output is trusted internal data (not external API).
  // Full Zod validation omitted for performance — mupdf schema is stable.

  const textLines: TextLine[] = [];
  for (const block of json.blocks) {
    if (block.type !== "text" || block.lines == null) continue;
    for (const line of block.lines) {
      const text = line.text ?? "";
      if (text.trim().length === 0) continue;
      textLines.push({
        text,
        x: line.bbox.x,
        y: line.bbox.y,
        w: line.bbox.w,
        h: line.bbox.h,
        font: line.font,
      });
    }
  }

  const result: CachedPage = { pngBuffer, width, height, textLines };
  pageCache.set(pageNum, result);
  return result;
}

/** Release all cached data (call between documents). */
export function clearDocCache(): void {
  pageCache.clear();
  cachedDoc = null;
}

// ── Structured block extraction (no PNG render) ─────────────

export interface StructuredBlock {
  lines: Array<{
    text: string;
    bbox: { x1: number; y1: number; x2: number; y2: number };
    font?: FontInfo;
  }>;
  bbox: { x1: number; y1: number; x2: number; y2: number };
}

export interface StructuredPage {
  pageNum: number;
  pageSize: { width: number; height: number };
  blocks: StructuredBlock[];
  totalChars: number;
}

/**
 * Extract structured text blocks from a PDF page WITHOUT rendering to PNG.
 * Preserves block → line → text + font + bbox hierarchy.
 * Much faster than getPage() since no image rendering is needed.
 */
export function extractStructuredPage(pdfPath: string, pageNum: number): StructuredPage {
  const { doc } = getDoc(pdfPath);
  const page = doc.loadPage(pageNum);
  const pageWidth = page.getBounds()[2] - page.getBounds()[0];
  const pageHeight = page.getBounds()[3] - page.getBounds()[1];

  const stext = page.toStructuredText("preserve-whitespace");
  const raw: unknown = JSON.parse(stext.asJSON());
  const json = raw as {
    blocks: Array<{
      type: string;
      lines?: Array<{
        bbox: { x: number; y: number; w: number; h: number };
        text?: string;
        font?: FontInfo;
      }>;
    }>;
  };

  const blocks: StructuredBlock[] = [];
  let totalChars = 0;

  for (const block of json.blocks) {
    if (block.type !== "text" || block.lines == null) continue;

    const blockLines: StructuredBlock["lines"] = [];
    for (const line of block.lines) {
      const text = line.text ?? "";
      if (text.trim().length === 0) continue;
      blockLines.push({
        text: text.trimEnd(),
        bbox: {
          x1: line.bbox.x,
          y1: line.bbox.y,
          x2: line.bbox.x + line.bbox.w,
          y2: line.bbox.y + line.bbox.h,
        },
        font: line.font,
      });
    }

    if (blockLines.length === 0) continue;

    // Compute block bbox from line extents
    const bbox = {
      x1: Math.min(...blockLines.map((l) => l.bbox.x1)),
      y1: Math.min(...blockLines.map((l) => l.bbox.y1)),
      x2: Math.max(...blockLines.map((l) => l.bbox.x2)),
      y2: Math.max(...blockLines.map((l) => l.bbox.y2)),
    };

    totalChars += blockLines.reduce((sum, l) => sum + l.text.length, 0);
    blocks.push({ lines: blockLines, bbox });
  }

  return { pageNum, pageSize: { width: pageWidth, height: pageHeight }, blocks, totalChars };
}

// ── Public API ──────────────────────────────────────────────

/** Get PDF page count. */
export function getPageCount(pdfPath: string): number {
  return getDoc(pdfPath).pageCount;
}

/** Render a PDF page to PNG buffer (2x zoom). */
export function renderPage(pdfPath: string, pageNum: number): Buffer {
  return getPage(pdfPath, pageNum).pngBuffer;
}

/** Get rendered image dimensions. */
export function getPageImageSize(pdfPath: string, pageNum: number): { width: number; height: number } {
  const { width, height } = getPage(pdfPath, pageNum);
  return { width, height };
}

/**
 * Extract text from multiple image-coordinate bounding boxes on the same page.
 * Uses cached text lines — no repeated PDF parsing.
 */
export function extractTextsForRegions(pdfPath: string, pageNum: number, imageBoxes: BBox[]): string[] {
  const { textLines } = getPage(pdfPath, pageNum);

  return imageBoxes.map((box) => {
    // Convert image coords → PDF coords
    const pdfBox: BBox = {
      x1: box.x1 / PDF_RENDER_ZOOM,
      y1: box.y1 / PDF_RENDER_ZOOM,
      x2: box.x2 / PDF_RENDER_ZOOM,
      y2: box.y2 / PDF_RENDER_ZOOM,
    };

    // Match text lines that overlap with the region
    const matched: TextLine[] = [];
    for (const line of textLines) {
      const lineRight = line.x + line.w;
      const lineBottom = line.y + line.h;
      const overlapX = line.x < pdfBox.x2 && lineRight > pdfBox.x1;
      const overlapY = line.y < pdfBox.y2 && lineBottom > pdfBox.y1;
      if (overlapX && overlapY) {
        matched.push(line);
      }
    }

    // Sort by y then x
    matched.sort((a, b) => {
      const dy = a.y - b.y;
      if (Math.abs(dy) > 3) return dy;
      return a.x - b.x;
    });

    return matched.map((t) => t.text).join("");
  });
}

/**
 * Extract text for each cell in a table grid (uniform cell layout).
 */
export function extractTableCellTexts(
  pdfPath: string,
  pageNum: number,
  tableImageBox: BBox,
  numRows: number,
  numCols: number,
): string[] {
  const tBox: BBox = {
    x1: tableImageBox.x1 / PDF_RENDER_ZOOM,
    y1: tableImageBox.y1 / PDF_RENDER_ZOOM,
    x2: tableImageBox.x2 / PDF_RENDER_ZOOM,
    y2: tableImageBox.y2 / PDF_RENDER_ZOOM,
  };

  const tableW = tBox.x2 - tBox.x1;
  const tableH = tBox.y2 - tBox.y1;
  const cellW = tableW / numCols;
  const cellH = tableH / numRows;

  const cellBoxes: BBox[] = [];
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      cellBoxes.push({
        // Convert back to image coords for extractTextsForRegions
        x1: (tBox.x1 + c * cellW) * PDF_RENDER_ZOOM,
        y1: (tBox.y1 + r * cellH) * PDF_RENDER_ZOOM,
        x2: (tBox.x1 + (c + 1) * cellW) * PDF_RENDER_ZOOM,
        y2: (tBox.y1 + (r + 1) * cellH) * PDF_RENDER_ZOOM,
      });
    }
  }

  return extractTextsForRegions(pdfPath, pageNum, cellBoxes);
}
