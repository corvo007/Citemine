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
 *   4. Exclude MuPDF blocks overlapping with table/figure/header/footer, and with text the layout model labels as
 *      never evidence (reference lists, margin text, first-page footnotes; LayoutLabels)
 *   5. Assign PPV3 labels to surviving MuPDF blocks
 *   6. Table regions → TATR (NCNN) → row/col grid → Markdown (~50ms Vulkan)
 *   7. Caption association + image extraction
 *   8. PostProcessor (ParaSplit + TextAssembler)
 *
 * Every stage is timed (Lib/Pipeline/StageTimings) and the timings return with the regions, for the
 * run's trace on the main thread.
 */

import type { BBox, ContentRegion, ExtractionIssue, TextLine } from "@/Types/Retrieval";
import type { LocalExtractionOptions } from "./LocalExtractorProtocol";
import type { NativeDetection, NativeBBox, NativePageData, NativeTextLine, NativeBlock } from "@citemine/docext";
import { loadDocext, docext } from "@/Lib/Native/Docext";
import { postProcessLocalRegions } from "./PostProcessor";
import { boundsOfLines, findMarginLineNumbers, isMarginLineNumber, type PageDimensions } from "./PdfTextGeometry";
import { reconstructTable, TableReconstructionError } from "./TableStructure";
import { isOutsideMarginalLine, splitIndependentTableBoxes } from "./TableBandRepair";
import {
  composeSpacingAccents,
  measureTextLayer,
  flagSuspectGlyphs,
  flagUnrecognizedGlyphs,
  preserveNumericScripts,
  repairControlGlyphs,
  restoreDegreeSigns,
} from "./PdfNativeText";
import { tableTextInReadingOrder } from "./TableTextFallback";
import { completeFigureRegions } from "./PdfFigureRegions";
import { orderByLayout } from "./ReadingOrder";
import { mergeContinuedTables } from "./TableContinuation";
import { UnreadablePdfError } from "./Types";
import {
  createStageRecorder,
  type StageRecorder,
  type StageSpanTarget,
  type StageTiming,
} from "@/Lib/Pipeline/StageTimings";
import { OCR_CACHE_VERSION, PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";
import { createHash } from "node:crypto";
import { join, resolve, basename } from "node:path";
import { resolveDataDir, resolveResource } from "@/Lib/Paths";
import { mkdirSync, readFileSync } from "node:fs";
import { log } from "@/Lib/Logger";
import { isNonEvidenceLayoutLabel } from "./LayoutLabels";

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
  algorithm: "Text",
  vertical_text: "Text",
  inline_formula: "Text",
  figure_title: "Caption",
};

function ppv3ToLayoutLabel(ppv3Label: string): string {
  return PPV3_TO_LAYOUT_LABEL[ppv3Label] ?? "Text";
}

// ── Main API ────────────────────────────────────────────────

/** Runs on the local extraction thread; the OCR adapter and other callers reach it through LocalExtractorThread. */
export type LocalDoclingConfig = LocalExtractionOptions & { signal?: AbortSignal; trace?: StageSpanTarget };

// ── Y-sorted spatial index for text line matching ────────────

class TextLineIndex {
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
    // Short vertical numbers can have wide boxes; PDF writing direction is authoritative.
    if (line.direction.y < -Math.abs(line.direction.x)) rotated++;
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
function rotatedTableBox(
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
function sameCrop(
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

const MIN_IMAGE_DIM = 120;

// Largest share of the kept words that may hold an unmapped glyph (U+FFFD) for the local result to
// stand. Measured on PMC articles: papers whose prose reads stay under 4% (symbols in equations and
// tables), a figure set as lone unmapped glyphs and read as text reaches 15%, a garbled layer ~100%.
const MAX_DAMAGED_WORD_SHARE = 0.1;

/**
 * A document's OCR budget, counted after the model is warm: 30 s plus 5 s a page, checked between
 * pages. 112 documents (up to 48 pages, 11-01–11-07) took 0.32 s a page median, 1.24 s p99 and 2.48 s
 * at most, so only a stuck extraction reaches it. A single native call that never returns is not covered.
 */
const OCR_BASE_BUDGET_MS = 30_000;
const OCR_PAGE_BUDGET_MS = 5_000;

// ── Table Markdown Builder ──────────────────────────────────
function buildMarkdownFromStructure(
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

const mergeCrossPageTables = mergeContinuedTables;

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

export function resolveModelDir(): string {
  if (process.env["CITEMINE_MODELS_DIR"] != null) return process.env["CITEMINE_MODELS_DIR"];
  return resolveResource("models");
}

/**
 * Load the addon and its models, once per thread: TATR and the layout model (CoreML compiles it here,
 * about 12 s on Apple Silicon). Every extraction starts with it; later calls return at once.
 */
export async function warmUpLocalExtraction(): Promise<void> {
  await loadDocext(); // dynamic ESM load (CJS-SEA safe); enables docext() below
  const modelDir = resolveModelDir();
  await docext().init({
    modelDir,
    forceCpu: process.env["CITEMINE_FORCE_CPU"] === "1",
    cacheDir: compiledModelCacheDir(join(modelDir, "pp_doclayoutv3.onnx")),
  });
}

/**
 * The compiled layout model lives under the data directory, in a folder named after the model
 * file's content, so a changed model file compiles afresh instead of loading a stale build.
 * Reading the 130 MB file costs about 0.1 s once per process.
 */
function compiledModelCacheDir(modelPath: string): string {
  const hash = createHash("sha256").update(readFileSync(modelPath)).digest("hex").slice(0, 16);
  const dir = join(resolveDataDir(), "cache", "layout-model", hash);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// ── Main Extraction ─────────────────────────────────────────

export async function extractWithLocalDocling(
  pdfPath: string,
  config?: LocalDoclingConfig,
): Promise<{ regions: ContentRegion[]; timings: StageTiming[] }> {
  const threshold = config?.confidenceThreshold ?? 0.25;
  const enableTables = config?.enableTableRecognition ?? true;
  const skipImages = config?.skipImages ?? false;
  const signal = config?.signal;
  const stages = createStageRecorder();

  await stages.timeAsync("ocr:warm_up", warmUpLocalExtraction);

  const absPath = resolve(pdfPath).replace(/\\/g, "/");

  const pdfBasename = basename(pdfPath).replace(/\.pdf$/i, "");
  const contentHash = pdfBasename.length === 64 ? pdfBasename : createHash("md5").update(absPath).digest("hex");

  const realPageCount = docext().getPageCount(absPath);
  if (realPageCount === 0) throw new UnreadablePdfError("PDF has 0 pages: the file is damaged or incomplete");
  const deadlineAt = Date.now() + OCR_BASE_BUDGET_MS + OCR_PAGE_BUDGET_MS * realPageCount;

  const pageCache = new Map<number, NativePageData>();
  function getPage(p: number): NativePageData {
    let pg = pageCache.get(p);
    if (pg == null) {
      const endText = stages.begin("ocr:page_text");
      const raw = docext().extractPage(absPath, p, PDF_RENDER_ZOOM);
      endText({
        page: p + 1,
        lines: raw.textLines.length,
        chars: raw.textLines.reduce((n, line) => n + line.chars.length, 0),
      });
      const endRepair = stages.begin("ocr:text_repair");
      const readable = <T extends { text: string }>(line: T) => line.text.trim().length > 0;
      pg = {
        ...raw,
        textLines: raw.textLines
          .map(repairControlGlyphs)
          .map(composeSpacingAccents)
          .map(restoreDegreeSigns)
          .filter(readable)
          .map(preserveNumericScripts),
        blocks: raw.blocks
          .map((block) => ({
            ...block,
            lines: block.lines
              .map(repairControlGlyphs)
              .map(composeSpacingAccents)
              .map(restoreDegreeSigns)
              .filter(readable)
              .map(preserveNumericScripts),
          }))
          .filter((block) => block.lines.length > 0),
      };
      endRepair({ page: p + 1 });
      pageCache.set(p, pg);
    }
    return pg;
  }

  // ── Quality preflight: is there a text layer at all? ──
  // Sample pages across the document, not the front matter: a cover sheet, blank page or
  // full-page figure must not make a text PDF look scanned. Samples stay out of the page cache.
  // Pages are measured in readable characters and damaged words: a layer of unmapped glyphs (all
  // U+FFFD) is no text layer either, so that PDF goes to the next OCR provider without being read
  // further. Damage spread over part of the document is judged once every page is read (after the loop).
  const endPreflight = stages.begin("ocr:preflight");
  const samples = [...new Set([0, 1, 2, 3, 4].map((i) => Math.floor((i * (realPageCount - 1)) / 4)))];
  const perPageReadable: number[] = [];
  let sampledWords = 0,
    sampledDamaged = 0;
  for (const p of samples) {
    const { readable, words, damagedWords } = measureTextLayer(getPage(p).blocks.flatMap((block) => block.lines));
    perPageReadable.push(readable);
    sampledWords += words;
    sampledDamaged += damagedWords;
    if (p > 0) pageCache.delete(p);
  }
  perPageReadable.sort((a, b) => a - b);
  const medianReadable = perPageReadable[Math.floor(perPageReadable.length / 2)] ?? 0;
  // Only a missing or unmapped text layer stops local extraction; short or figure-heavy pages are still extracted.
  if (medianReadable < 50 || sampledDamaged * 2 > sampledWords) {
    throw new Error(
      `PDF has no usable text layer (median ${medianReadable} readable chars/page, ${sampledDamaged} of ${sampledWords} sampled words unmapped); it needs an OCR provider.`,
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
  endPreflight({ pages: realPageCount });

  const allRegions: ContentRegion[] = [];
  const pageDimensions = new Map<number, PageDimensions>();
  let pageWidth = 595;
  let remappedGlyphs = 0;
  const suspectGlyphs = new Map<number, NativePageData["suspectGlyphs"]>();
  const documentText = { words: 0, damagedWords: 0 };

  // A page's text and its layout detection. The next page is submitted as soon as this page's
  // detection is back, so the layout model works on it while this page's tables and images are
  // handled on this thread. One detection is in flight at a time, so submitting never waits for
  // the model's lock. A job that fails leaves at most one detection running; its result is dropped.
  type PageInFlight = { page: NativePageData; layout: Promise<NativeDetection[]> };
  const submitPage = (p: number): PageInFlight => {
    const page = getPage(p);
    const endLayout = stages.begin("ocr:layout");
    const layout = docext()
      .detectLayout(page.rgbBuffer, page.width, page.height, threshold)
      .then((dets) => {
        endLayout({ page: p + 1, detections: dets.length });
        return dets;
      });
    layout.catch(() => undefined); // its failure is thrown where it is awaited, not as an unhandled rejection
    return { page, layout };
  };
  let ahead: PageInFlight | null = null;

  for (let pageNum = 0; pageNum < realPageCount; pageNum++) {
    const pageRegionStart = allRegions.length;
    if (signal?.aborted === true) {
      const err = new Error("OCR aborted");
      err.name = "AbortError";
      throw err;
    }
    if (Date.now() > deadlineAt) {
      const err = new Error(`OCR exceeded its budget for ${realPageCount} pages at page ${pageNum + 1}`);
      err.name = "TimeoutError";
      throw err;
    }
    const endPage = stages.begin("ocr:page");
    // ── Phase 1: Extract page (MuPDF C in addon — pixels + text in one call) and detect its layout ──
    const current = ahead ?? submitPage(pageNum);
    ahead = null;
    const pageData = current.page;
    if (pageNum > 0) pageCache.delete(pageNum - 1);
    if (pageNum === 0) pageWidth = pageData.pageWidth;
    remappedGlyphs += pageData.remappedGlyphs;
    if (pageData.suspectGlyphs.length > 0) suspectGlyphs.set(pageNum + 1, pageData.suspectGlyphs);
    // The next page's text is read while this page's detection runs.
    if (pageNum + 1 < realPageCount) getPage(pageNum + 1);

    const rawDetections = await current.layout;
    if (pageNum + 1 < realPageCount) ahead = submitPage(pageNum + 1);
    const detections = removeOverlappingDetections(rawDetections);
    pageDimensions.set(pageNum + 1, { width: pageData.pageWidth, height: pageData.pageHeight });
    const marginNumbers = findMarginLineNumbers(
      pageData.blocks.flatMap((block) => block.lines),
      pageData.pageWidth,
      scaleDetsToPdf(
        detections.filter((det) => det.label === TABLE_LABEL || IMAGE_LABELS.has(det.label)),
        PDF_RENDER_ZOOM,
      ),
    );
    // Apply the same gutter filter to prose, captions and table text matching.
    const pageTextLines = pageData.textLines.filter(
      (line) =>
        !isMarginLineNumber(
          {
            text: line.text,
            bbox: { x1: line.x, y1: line.y, x2: line.x + line.w, y2: line.y + line.h },
          },
          marginNumbers,
        ),
    );
    const textIndex = new TextLineIndex(pageTextLines);

    // ── Phase 2: Classify detections by PPV3 label ──
    const excludeDets: NativeDetection[] = [];
    const tableDets: NativeDetection[] = [];
    const imageDets: NativeDetection[] = [];
    const captionDets: NativeDetection[] = [];
    const textDets: NativeDetection[] = [];

    // Page furniture and text the layout model labels as never evidence (LayoutLabels) go before any text is read.
    const excluded = (det: NativeDetection) =>
      EXCLUDE_LABELS.has(det.label) || isNonEvidenceLayoutLabel(det.label, pageNum);
    for (const det of detections) {
      if (excluded(det)) {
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

    const nonTextBoxes = scaleDetsToPdf([...excludeDets, ...imageDets], PDF_RENDER_ZOOM);
    const qualityLines = pageTextLines.filter(
      (line) =>
        !nonTextBoxes.some(
          (box) => bboxOverlapRatio({ x1: line.x, y1: line.y, x2: line.x + line.w, y2: line.y + line.h }, box) > 0.5,
        ),
    );
    const pageText = measureTextLayer(qualityLines);
    documentText.words += pageText.words;
    documentText.damagedWords += pageText.damagedWords;
    if (pageText.damagedWords > 0) {
      log.warn(
        { module: "LocalExtractor" },
        `PDF p${pageNum + 1} has ${pageText.damagedWords} words with unmapped U+FFFD glyphs; affected regions are flagged, not repaired.`,
      );
    }

    // ── Phase 3: Caption matching ──
    const captionMap = new Map<NativeDetection, string>();
    const tableCaptionDets = new Set<NativeDetection>();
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
      const tableCaption = /^\s*(?:Table|Tab\.|表)\s*\w/i.test(capText);
      const figureCaption = /^\s*(?:Fig(?:ure)?\.?|Scheme|图)\s*\w/i.test(capText);
      const targets = tableCaption ? tableDets : figureCaption ? imageDets : [...tableDets, ...imageDets];
      for (const target of targets) {
        const hOverlap = Math.min(capDet.box[2], target.box[2]) - Math.max(capDet.box[0], target.box[0]);
        const minWidth = Math.min(capDet.box[2] - capDet.box[0], target.box[2] - target.box[0]);
        if (minWidth <= 0 || hOverlap / minWidth < 0.3) continue;
        const dist = Math.max(0, capDet.box[1] - target.box[3], target.box[1] - capDet.box[3]);
        if (dist < bestDist) {
          bestDist = dist;
          bestTarget = target;
        }
      }
      if (bestTarget != null && bestDist < PDF_RENDER_ZOOM * 80) {
        const existing = captionMap.get(bestTarget);
        captionMap.set(bestTarget, existing != null ? existing + " " + capText.trim() : capText.trim());
        if (tableDets.includes(bestTarget)) tableCaptionDets.add(capDet);
      }
    }

    // ── Phase 4: Pre-scale detections to PDF coords + exclude MuPDF blocks ──
    const zoom = PDF_RENDER_ZOOM;
    // A table object carries its own caption with its rows, so that caption is not repeated as prose.
    const excludeBoxesPdf = scaleDetsToPdf(
      [...excludeDets, ...(enableTables ? [...tableDets, ...tableCaptionDets] : []), ...imageDets],
      zoom,
    );
    // Keep other caption text as independently locatable evidence, including vector
    // figures or skipImages requests where no image object will be emitted.
    const scaledTextDets = scaleDetsToPdf([...textDets, ...captionDets], zoom);

    // A MuPDF block may contain both a gutter label and actual prose. Filter
    // individual lines, then recompute its bounds; do not drop the whole block.
    const textBlocks: NativeBlock[] = pageData.blocks.flatMap((block) => {
      const lines = block.lines.filter(
        (line) =>
          line.text.trim().length > 0 &&
          !isMarginLineNumber(line, marginNumbers) &&
          !excludeBoxesPdf.some((exc) => bboxOverlapRatio(line.bbox, exc) > 0.5),
      );
      return lines.length === 0 ? [] : [{ ...block, lines, bbox: boundsOfLines(lines) }];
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
        let extractionIssue: ExtractionIssue | undefined;
        let structureIndex = textIndex;
        let structureBox = tableBox;
        let structureImage = { rgbBuffer: pageData.rgbBuffer, width: pageData.width, height: pageData.height };
        let rotated = false;
        try {
          rotated = isTableRotated(textIndex, tableBox);

          if (rotated) {
            const prep = prepareRotatedTable(
              pageData.rgbBuffer,
              pageData.width,
              pageData.height,
              tableBox,
              pageTextLines,
            );
            structureIndex = new TextLineIndex(prep.textLines);
            structureBox = prep.tableBox;
            structureImage = prep;
            const result = await stages.timeAsync("ocr:tatr", () =>
              docext().detectTableFromPage(
                prep.rgbBuffer,
                prep.width,
                prep.height,
                prep.tableBox.x1,
                prep.tableBox.y1,
                prep.tableBox.x2,
                prep.tableBox.y2,
              ),
            );
            tableMarkdown = buildMarkdownFromStructure(
              result.rows,
              result.cols,
              result.headers,
              result.spanningCells,
              structureIndex,
              structureBox,
              stages,
            );
          } else {
            const result = await stages.timeAsync("ocr:tatr", () =>
              docext().detectTableFromPage(
                pageData.rgbBuffer,
                pageData.width,
                pageData.height,
                tableBox.x1,
                tableBox.y1,
                tableBox.x2,
                tableBox.y2,
              ),
            );
            const parts = splitIndependentTableBoxes(
              result.cols,
              result.spanningCells,
              textIndex.linesInPdfBox(detBoxToPdfBbox(det.box)),
              zoom,
              tableBox,
            );
            if (parts.length > 1) {
              for (const part of parts) {
                const child: NativeDetection = { ...det, box: [part.x1, part.y1, part.x2, part.y2] };
                tableDets.push(child);
                const caption = captionMap.get(det);
                if (caption != null) captionMap.set(child, caption);
              }
              log.info(
                { module: "LocalExtractor", page: pageNum + 1, parts },
                "Re-recognizing independent side-by-side tables",
              );
              continue;
            }
            tableMarkdown = buildMarkdownFromStructure(
              result.rows,
              result.cols,
              result.headers,
              result.spanningCells,
              textIndex,
              tableBox,
              stages,
            );
          }
        } catch (err) {
          log.warn(
            { module: "LocalExtractor" },
            `Reconstructing table from PDF text geometry on p${pageNum + 1}: ${(err as Error).message?.slice(0, 100)}`,
          );
          try {
            if (err instanceof TableReconstructionError) {
              // A different crop gives the recognizer new context after all geometric repairs failed.
              // The padding comes from the page: a rotated table was cropped tight before rotating,
              // and padding that crop clamps back to the same pixels, which give the same structure.
              const padding = PDF_RENDER_ZOOM * 12;
              const paddedBox: BBox = {
                x1: Math.max(0, tableBox.x1 - padding),
                y1: Math.max(0, tableBox.y1 - padding),
                x2: Math.min(pageData.width, tableBox.x2 + padding),
                y2: Math.min(pageData.height, tableBox.y2 + padding),
              };
              const retryPrep = rotated
                ? prepareRotatedTable(pageData.rgbBuffer, pageData.width, pageData.height, paddedBox, pageTextLines)
                : null;
              const retryImage = retryPrep ?? structureImage;
              const retryBox = retryPrep?.tableBox ?? paddedBox;
              if (sameCrop(retryImage, retryBox, structureImage, structureBox)) throw err;
              const retry = await stages.timeAsync("ocr:tatr", () =>
                docext().detectTableFromPage(
                  retryImage.rgbBuffer,
                  retryImage.width,
                  retryImage.height,
                  retryBox.x1,
                  retryBox.y1,
                  retryBox.x2,
                  retryBox.y2,
                ),
              );
              // Cells are matched to the table's own text, not to the padding around it.
              tableMarkdown = buildMarkdownFromStructure(
                retry.rows,
                retry.cols,
                retry.headers,
                retry.spanningCells,
                retryPrep != null ? new TextLineIndex(retryPrep.textLines) : structureIndex,
                retryPrep != null ? rotatedTableBox(retryPrep, tableBox) : structureBox,
                stages,
              );
            } else {
              tableMarkdown = buildMarkdownFromStructure([], [], [], [], structureIndex, structureBox, stages);
            }
          } catch (retryErr) {
            if (!(retryErr instanceof TableReconstructionError)) throw retryErr;
            // One unresolved table must not discard the paper. Prefer the grid with the fewest issues,
            // then the table's native text in reading order, then only its image.
            const pdfBox = {
              x1: structureBox.x1 / zoom,
              y1: structureBox.y1 / zoom,
              x2: structureBox.x2 / zoom,
              y2: structureBox.y2 / zoom,
            };
            const grid = retryErr.bestEffort ?? (err instanceof TableReconstructionError ? err.bestEffort : null);
            tableMarkdown = grid ?? tableTextInReadingOrder(structureIndex.linesInPdfBox(pdfBox), pdfBox);
            extractionIssue =
              grid != null
                ? {
                    kind: "table_structure_unverified",
                    detail: "Cell structure could not be validated; rows or columns may be misaligned",
                  }
                : tableMarkdown.length > 0
                  ? {
                      kind: "table_structure_unverified",
                      detail: "No cell grid could be built; the table's PDF text is kept in reading order",
                    }
                  : { kind: "table_image_only", detail: "The PDF has no text for this table; only its image is kept" };
            log.warn(
              { module: "LocalExtractor", attempts: retryErr.attempts },
              `Table on p${pageNum + 1} kept as ${extractionIssue.kind}`,
            );
          }
        }

        const sourceIndex = new TextLineIndex(
          textIndex
            .linesInPdfBox(detBoxToPdfBbox(det.box))
            .filter((line) => !isOutsideMarginalLine(line, detBoxToPdfBbox(det.box))),
        );
        const sourceLines = matchTextLinesInBox(sourceIndex, tableBox).map((line) => ({
          ...line,
          bbox: {
            x1: line.bbox.x1 / zoom,
            y1: line.bbox.y1 / zoom,
            x2: line.bbox.x2 / zoom,
            y2: line.bbox.y2 / zoom,
          },
        }));
        const detBbox = boundsOfLines([{ text: "", bbox: detBoxToPdfBbox(det.box) }, ...sourceLines]);
        let imagePath: string | null = null;
        // An unverified or image-only table needs its source image for checking and later OCR.
        if (!skipImages || extractionIssue != null) {
          const mediaDir = join(resolveDataDir(), "media", contentHash, `v${OCR_CACHE_VERSION}`);
          mkdirSync(mediaDir, { recursive: true });
          const key = createHash("sha256").update(JSON.stringify(detBbox)).digest("hex").slice(0, 16);
          const path = join(mediaDir, `${contentHash}_p${pageNum}_table_${key}.png`);
          if (
            stages.time("ocr:image_ops", () =>
              docext().cropAndSavePng(
                pageData.rgbBuffer,
                pageData.width,
                pageData.height,
                Math.max(0, Math.floor(detBbox.x1 * zoom)),
                Math.max(0, Math.floor(detBbox.y1 * zoom)),
                Math.min(pageData.width, Math.ceil(detBbox.x2 * zoom)),
                Math.min(pageData.height, Math.ceil(detBbox.y2 * zoom)),
                path,
              ),
            )
          )
            imagePath = path;
          else log.warn({ module: "LocalExtractor" }, `Could not save source table from PDF page ${pageNum + 1}.`);
        }
        allRegions.push({
          type: "table",
          pageNum: pageNum + 1,
          content: tableMarkdown,
          caption: captionMap.get(det) ?? null,
          imagePath,
          bbox: detBbox,
          layoutLabel: det.label,
          lines: sourceLines,
          extractionIssue,
        });
      }
    }

    // ── Phase 7: Complete page-rendered figures, then unmatched embedded images ──
    if (!skipImages) {
      const mediaDir = join(resolveDataDir(), "media", contentHash, `v${OCR_CACHE_VERSION}`);
      mkdirSync(mediaDir, { recursive: true });
      const images = stages.time("ocr:image_ops", () =>
        docext().extractImages(absPath, pageNum, mediaDir, contentHash, MIN_IMAGE_DIM, 85),
      );
      const exportedFigureBoxes: BBox[] = [];
      for (const figure of completeFigureRegions(imageDets, images, captionMap, zoom)) {
        const [x1, y1, x2, y2] = figure.box;
        const box = {
          x1: Math.max(0, Math.floor(x1)),
          y1: Math.max(0, Math.floor(y1)),
          x2: Math.min(pageData.width, Math.ceil(x2)),
          y2: Math.min(pageData.height, Math.ceil(y2)),
        };
        if (box.x2 - box.x1 < MIN_IMAGE_DIM || box.y2 - box.y1 < MIN_IMAGE_DIM) continue;
        const figureKey = createHash("sha256").update(JSON.stringify(box)).digest("hex").slice(0, 16);
        const imagePath = join(mediaDir, `${contentHash}_p${pageNum}_figure_${figureKey}.png`);
        const saved = stages.time("ocr:image_ops", () =>
          docext().cropAndSavePng(
            pageData.rgbBuffer,
            pageData.width,
            pageData.height,
            box.x1,
            box.y1,
            box.x2,
            box.y2,
            imagePath,
          ),
        );
        // A figure image that cannot be written must not discard the paper; its caption is still evidence.
        if (!saved)
          log.warn({ module: "LocalExtractor" }, `Could not save complete figure from PDF page ${pageNum + 1}.`);
        const bbox = detBoxToPdfBbox([box.x1, box.y1, box.x2, box.y2]);
        exportedFigureBoxes.push(bbox);
        const caption = figure.caption;
        allRegions.push({
          type: figure.label === "chart" ? "chart" : "image",
          pageNum: pageNum + 1,
          content: caption ?? matchTextInBox(textIndex, box),
          caption,
          imagePath: saved ? imagePath : null,
          bbox,
          layoutLabel: figure.label,
          lines: [],
        });
      }
      for (const img of images) {
        if (exportedFigureBoxes.some((box) => bboxOverlapRatio(img.bbox, box) > 0.5)) continue;
        if (scaleDetsToPdf([...excludeDets, ...tableDets], zoom).some((box) => bboxOverlapRatio(img.bbox, box) > 0.5))
          continue;
        // Match caption from PPV3 figure_title by proximity to image bbox
        let caption: string | null = null;
        let bestCaptionDistance = Infinity;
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
            const dist = Math.max(0, capBox.y1 - img.bbox.y2, img.bbox.y1 - capBox.y2);
            if (dist < 80 && dist < bestCaptionDistance) {
              const capText = matchTextInBox(textIndex, {
                x1: capDet.box[0],
                y1: capDet.box[1],
                x2: capDet.box[2],
                y2: capDet.box[3],
              });
              if (capText.trim().length > 0 && !/^\s*(?:Table|Tab\.|表)\s*\w/i.test(capText)) {
                caption = capText.trim();
                bestCaptionDistance = dist;
              }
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
    const readingAreas = detections.flatMap((det) =>
      excluded(det) || det.readOrder == null ? [] : [{ box: detBoxToPdfBbox(det.box), order: det.readOrder }],
    );
    allRegions.splice(pageRegionStart, Infinity, ...orderByLayout(allRegions.slice(pageRegionStart), readingAreas));
    for (const region of allRegions.slice(pageRegionStart)) {
      const sourceLinks = pageData.links
        .filter((link) => bboxOverlapRatio(link.bbox, region.bbox) > 0)
        .map((link) => {
          const label = textIndex
            .linesInPdfBox(link.bbox)
            .map((line) =>
              line.chars
                .filter((char) => {
                  const x = char.x + char.w / 2,
                    y = char.y + char.h / 2;
                  return x >= link.bbox.x1 && x <= link.bbox.x2 && y >= link.bbox.y1 && y <= link.bbox.y2;
                })
                .map((char) => char.text)
                .join(""),
            )
            .join(" ")
            .trim();
          return {
            url: link.uri,
            label,
            kind: link.uri.startsWith("#") ? ("pdf_destination" as const) : ("link" as const),
          };
        });
      if (sourceLinks.length > 0) region.sourceLinks = sourceLinks;
    }
    endPage({ page: pageNum + 1, regions: allRegions.length - pageRegionStart, tables: tableDets.length });
  }

  // The local result is kept only when most of the text reads: otherwise the paper goes to the next
  // OCR provider instead of being stored with whole pages of replacement characters.
  const damagedShare = documentText.damagedWords / Math.max(1, documentText.words);
  if (damagedShare > MAX_DAMAGED_WORD_SHARE) {
    throw new Error(
      `PDF text layer has unmapped glyphs in ${(damagedShare * 100).toFixed(1)}% of its words (${documentText.damagedWords} of ${documentText.words}); it needs an OCR provider.`,
    );
  }

  // Symbols whose PDF text layer is wrong (e.g. "$" drawn as "≥"), restored from the docext glyph map.
  if (remappedGlyphs > 0)
    log.info({ module: "LocalExtractor", remappedGlyphs }, `Restored ${remappedGlyphs} mis-encoded symbols`);
  const regions = stages.time("ocr:post_process", () =>
    flagSuspectGlyphs(
      flagUnrecognizedGlyphs(
        postProcessLocalRegions(mergeCrossPageTables(allRegions), realPageCount, pageWidth, pageDimensions),
      ),
      suspectGlyphs,
    ),
  );
  return { regions, timings: stages.entries };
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
