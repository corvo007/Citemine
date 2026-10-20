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
import type { NativeDetection, NativeBBox, NativePageData, NativeTextLine, NativeBlock } from "@citemine/docext";
import { loadDocext, docext } from "@/Lib/Docext";
import { postProcessLocalRegions } from "./PostProcessor";
import { boundsOfLines, findMarginLineNumbers, isMarginLineNumber, type PageDimensions } from "./PdfTextGeometry";
import { tableStructureToMarkdown } from "./TableStructure";
import { mergeContinuedTables } from "./TableContinuation";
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
  figure_title: "Caption",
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

  const rotated = docext().cropRotateRgb(rgbBuffer, pageW, pageH, left, top, left + width, top + height, 90);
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
  return tableStructureToMarkdown(rows, cols, headers, spanningCells, textIndex, PDF_RENDER_ZOOM);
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

  await loadDocext(); // dynamic ESM load (CJS-SEA safe); enables docext() below
  await docext().init({ modelDir: resolveModelDir() });

  const absPath = resolve(pdfPath).replace(/\\/g, "/");

  const pdfBasename = basename(pdfPath).replace(/\.pdf$/i, "");
  const contentHash = pdfBasename.length === 64 ? pdfBasename : createHash("md5").update(absPath).digest("hex");

  const realPageCount = docext().getPageCount(absPath);
  if (realPageCount === 0) throw new Error("PDF has 0 pages");

  const pageCache = new Map<number, NativePageData>();
  function getPage(p: number): NativePageData {
    let pg = pageCache.get(p);
    if (pg == null) {
      pg = docext().extractPage(absPath, p, PDF_RENDER_ZOOM);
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
  const pageDimensions = new Map<number, PageDimensions>();
  let pageWidth = 595;

  for (let pageNum = 0; pageNum < realPageCount; pageNum++) {
    if (signal?.aborted === true) {
      const err = new Error("OCR aborted");
      err.name = "AbortError";
      throw err;
    }
    // ── Phase 1: Extract page (MuPDF C in addon — PNG + text in one call) ──
    const pageData = getPage(pageNum);
    if (pageNum > 0) pageCache.delete(pageNum - 1);
    if (pageNum === 0) pageWidth = pageData.pageWidth;

    const rawDetections = await docext().detectLayout(pageData.rgbBuffer, pageData.width, pageData.height, threshold);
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
      }
    }

    // ── Phase 4: Pre-scale detections to PDF coords + exclude MuPDF blocks ──
    const zoom = PDF_RENDER_ZOOM;
    const excludeBoxesPdf = scaleDetsToPdf([...excludeDets, ...(enableTables ? tableDets : []), ...imageDets], zoom);
    // Keep caption text as independently locatable evidence, including vector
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
        try {
          const rotated = isTableRotated(textIndex, tableBox);

          if (rotated) {
            const prep = prepareRotatedTable(
              pageData.rgbBuffer,
              pageData.width,
              pageData.height,
              tableBox,
              pageTextLines,
            );
            const result = await docext().detectTableFromPage(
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
            const result = await docext().detectTableFromPage(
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
      const images = docext().extractImages(absPath, pageNum, mediaDir, contentHash, MIN_IMAGE_DIM, 85);
      for (const img of images) {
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
  }

  const merged = mergeCrossPageTables(allRegions);
  return postProcessLocalRegions(merged, realPageCount, pageWidth, pageDimensions);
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
