/* eslint-disable @typescript-eslint/no-non-null-assertion -- bbox/detection access with validated indices */
/**
 * Local PDF extraction using ONNX models (Layout Heron + SLANet+).
 * Replaces remote OCR APIs for born-digital PDFs.
 *
 * Pipeline per page:
 *   1. Render PDF page → PNG (mupdf, in-process, ~60ms)
 *   2. Layout detection → sorted regions (LayoutDetector ONNX, ~50ms DML)
 *   3. Batch text extraction from PDF text layer (mupdf, ~4ms)
 *   4. Table regions → SLANet+ → Markdown (~100ms per table)
 *   5. Caption association: nearest-neighbor matching for figures + tables
 *   6. Assemble ContentRegion[]
 *
 * Zero Python dependency. Zero subprocess. Pure Node.js.
 */

import type { ContentRegion } from "@/Types/Retrieval";
import { getLayoutSession, getSlanetSession } from "@/Lib/OnnxSessionManager";
import { detectLayout } from "./LayoutDetector";
import { recognizeTableSlanet } from "./SlanetTableRecognizer";
import { postProcessRegions } from "./PostProcessor";
import { getPageCount } from "@/Lib/PdfTextExtractor";
import { PDF_RENDER_ZOOM } from "@/Lib/PipelineConstants";
import { getRenderPool, type PageRenderResult } from "@/Lib/PdfRenderPool";
import type { BBox } from "@/Lib/ImagePreprocess";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { mkdirSync, existsSync } from "node:fs";

// ── Detection → ContentRegion Mapping ───────────────────────

function detectionToContentType(label: string): ContentRegion["type"] | null {
  switch (label) {
    case "Text":
    case "Formula":
    case "List-item":
    case "Footnote":
    case "Code":
      return "text";
    case "Title":
    case "Section-header":
      return "text";
    case "Table":
      return "table";
    case "Picture":
      return "image";
    default:
      return null;
  }
}

// ── Main API ────────────────────────────────────────────────

export interface LocalDoclingConfig {
  confidenceThreshold?: number;
  enableTableRecognition?: boolean;
}

/**
 * Extract content from a born-digital PDF using local ONNX models.
 * Returns ContentRegion[] compatible with the existing ingestion pipeline.
 *
 * @throws Error if the PDF appears to be a scan (< 100 chars/page average)
 */
/**
 * Match text lines to a bounding box (image coords → PDF coords).
 */
function matchTextInBox(textLines: PageRenderResult["textLines"], imageBox: BBox): string {
  const z = PDF_RENDER_ZOOM;
  const pdfBox = { x1: imageBox.x1 / z, y1: imageBox.y1 / z, x2: imageBox.x2 / z, y2: imageBox.y2 / z };
  const matched: Array<{ text: string; x: number; y: number }> = [];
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
  return matched.map((t) => t.text).join("");
}

// ── Image Extraction ────────────────────────────────────────

const MIN_IMAGE_DIM = 80; // pixels in 2x-zoomed image
const MIN_IMAGE_AREA = 20000; // ~100x200 in 2x coords

/**
 * Crop a detected Picture region from the page PNG and save to media dir.
 * Filters out small images (icons, logos, decorations).
 * Returns the saved file path or null if too small.
 */
async function extractImage(
  pngBuffer: Buffer,
  box: BBox,
  contentHash: string,
  pageNum: number,
  imgIdx: number,
): Promise<string | null> {
  const w = Math.round(box.x2 - box.x1);
  const h = Math.round(box.y2 - box.y1);

  // Filter small images
  if (w < MIN_IMAGE_DIM || h < MIN_IMAGE_DIM || w * h < MIN_IMAGE_AREA) {
    return null;
  }

  const mediaDir = join(process.cwd(), "data", "media", contentHash);
  if (!existsSync(mediaDir)) mkdirSync(mediaDir, { recursive: true });

  // Clamp to image boundaries
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width ?? 1;
  const imgH = meta.height ?? 1;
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

// ── Caption Association ────────────────────────────────────

import type { Detection } from "./LayoutDetector";

/** Vertical distance between a caption and a figure/table (negative = overlap). */
function captionDistance(caption: Detection, target: Detection): number {
  // Caption below target
  const belowDist = caption.box[1] - target.box[3];
  // Caption above target
  const aboveDist = target.box[1] - caption.box[3];

  // Check horizontal overlap (caption should be roughly aligned with target)
  const hOverlap = Math.min(caption.box[2], target.box[2]) - Math.max(caption.box[0], target.box[0]);
  const captionWidth = caption.box[2] - caption.box[0];
  if (hOverlap < captionWidth * 0.3) return Infinity; // horizontally misaligned

  // Prefer below (most common), then above
  if (belowDist >= -20 && belowDist < 300) return belowDist;
  if (aboveDist >= -20 && aboveDist < 200) return aboveDist + 50; // penalty for above
  return Infinity;
}

const FIGURE_CAPTION_RE = /^(?:fig(?:ure|\.)?|图)\s*\.?\s*\d/i;
const TABLE_CAPTION_RE = /^(?:table|表)\s*\.?\s*\d/i;

/** Filter out captions that are actually watermarks or copyright notices. */
const WATERMARK_CAPTION_RE =
  /(?:downloaded from|wiley online|doi\.org|copyright|elsevier|springer|terms of use|authorized|creative commons)/i;

/**
 * Match Caption detections to Table/Picture detections on a page.
 * Uses nearest-neighbor with 1:1 assignment (each caption goes to at most one target).
 * Also scans text regions that start with "Figure X" or "Table X" as fallback captions.
 */
function matchCaptions(detections: Detection[], textLines: PageRenderResult["textLines"]): Map<Detection, string> {
  const result = new Map<Detection, string>();

  // Collect all Caption detections + their text (filtering watermarks)
  const captions: Array<{ det: Detection; text: string }> = [];
  for (const d of detections) {
    if (d.label !== "Caption") continue;
    const text = matchTextInBox(textLines, { x1: d.box[0], y1: d.box[1], x2: d.box[2], y2: d.box[3] });
    const trimmed = text.trim();
    if (trimmed.length > 0 && !WATERMARK_CAPTION_RE.test(trimmed)) {
      captions.push({ det: d, text: trimmed });
    }
  }

  // Also scan Text detections that look like captions (start with "Figure X" or "Table X")
  for (const d of detections) {
    if (d.label !== "Text" && d.label !== "Footnote") continue;
    const text = matchTextInBox(textLines, { x1: d.box[0], y1: d.box[1], x2: d.box[2], y2: d.box[3] });
    const trimmed = text.trim();
    if (FIGURE_CAPTION_RE.test(trimmed) || TABLE_CAPTION_RE.test(trimmed)) {
      captions.push({ det: d, text: trimmed });
    }
  }

  // Collect all Table and Picture targets
  const targets = detections.filter((d) => d.label === "Table" || d.label === "Picture");
  if (targets.length === 0 || captions.length === 0) return result;

  // Build distance matrix and assign greedily (nearest first, 1:1)
  const pairs: Array<{ caption: (typeof captions)[0]; target: Detection; dist: number }> = [];
  for (const cap of captions) {
    for (const tgt of targets) {
      // Type affinity: "Figure X" captions prefer Picture, "Table X" prefer Table
      const isFigCap = FIGURE_CAPTION_RE.test(cap.text);
      const isTblCap = TABLE_CAPTION_RE.test(cap.text);
      if (isFigCap && tgt.label !== "Picture") continue;
      if (isTblCap && tgt.label !== "Table") continue;

      const dist = captionDistance(cap.det, tgt);
      if (dist < Infinity) pairs.push({ caption: cap, target: tgt, dist });
    }
  }

  // If type-specific matching didn't find pairs, try untyped matching
  if (pairs.length === 0) {
    for (const cap of captions) {
      for (const tgt of targets) {
        const dist = captionDistance(cap.det, tgt);
        if (dist < Infinity) pairs.push({ caption: cap, target: tgt, dist });
      }
    }
  }

  pairs.sort((a, b) => a.dist - b.dist);

  const usedCaptions = new Set<Detection>();
  const usedTargets = new Set<Detection>();
  for (const { caption, target } of pairs) {
    if (usedCaptions.has(caption.det) || usedTargets.has(target)) continue;
    result.set(target, caption.text);
    usedCaptions.add(caption.det);
    usedTargets.add(target);
  }

  return result;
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

    // Column count match
    const currCols = countTableCols(curr.content);
    const nextCols = countTableCols(next.content);
    if (currCols !== nextCols || currCols === 0) continue;

    // Merge: append next's data rows to curr (skip next's header)
    const nextRows = next.content.split("\n").filter((l) => l.startsWith("|") && !l.includes("---"));
    // Skip the first row of next (it's likely a repeated header)
    const dataRows = nextRows.length > 1 ? nextRows.slice(1) : nextRows;
    regions[i] = {
      ...curr,
      content: curr.content + "\n" + dataRows.join("\n"),
      caption: curr.caption ?? next.caption,
    };
    toRemove.add(i + 1);
  }

  return regions.filter((_, i) => !toRemove.has(i));
}

function countTableCols(markdown: string): number {
  const firstRow = markdown.split("\n").find((l) => l.startsWith("|") && !l.includes("---"));
  if (firstRow == null) return 0;
  return firstRow.split("|").length - 2; // leading and trailing |
}

// ── Main API ──

export async function extractWithLocalDocling(pdfPath: string, config?: LocalDoclingConfig): Promise<ContentRegion[]> {
  const threshold = config?.confidenceThreshold ?? 0.25;
  const enableTables = config?.enableTableRecognition ?? true;
  const PREFETCH = 3; // Pre-render this many pages ahead

  const layoutSession = await getLayoutSession();
  const absPath = join(process.cwd(), pdfPath).replace(/\\/g, "/");
  const pageCount = getPageCount(absPath);
  const pool = getRenderPool();

  // Content hash for image directory (extract from filename, which is SHA-256 hash.pdf)
  const pdfBasename = pdfPath.split("/").pop()?.split("\\").pop()?.replace(".pdf", "") ?? "unknown";
  const contentHash = pdfBasename.length === 64 ? pdfBasename : createHash("md5").update(absPath).digest("hex");

  const allRegions: ContentRegion[] = [];
  let totalChars = 0;

  // ── Quality preflight: sample first 3 pages ──
  const SAMPLE_PAGES = Math.min(3, pageCount);
  let sampleChars = 0;
  let sampleTextRegions = 0;
  let sampleEmptyRegions = 0;

  for (let p = 0; p < SAMPLE_PAGES; p++) {
    const pageData = await pool.renderPage(absPath, p);
    const { detections } = await detectLayout(layoutSession, pageData.pngBuffer, threshold);
    for (const det of detections) {
      if (detectionToContentType(det.label) !== "text") continue;
      sampleTextRegions++;
      const text = matchTextInBox(pageData.textLines, {
        x1: det.box[0],
        y1: det.box[1],
        x2: det.box[2],
        y2: det.box[3],
      });
      sampleChars += text.length;
      if (text.trim().length === 0) sampleEmptyRegions++;
    }
  }

  // Fail fast if sample indicates poor quality
  const sampleAvgChars = sampleChars / Math.max(SAMPLE_PAGES, 1);
  const sampleEmptyRatio = sampleTextRegions > 0 ? sampleEmptyRegions / sampleTextRegions : 0;

  if (sampleAvgChars < 100) {
    throw new Error(
      `PDF appears to be scanned (sample avg ${sampleAvgChars.toFixed(0)} chars/page). Use OCR API instead.`,
    );
  }
  if (sampleEmptyRatio > 0.6) {
    throw new Error(
      `Extraction quality too low (${(sampleEmptyRatio * 100).toFixed(0)}% empty regions). Use OCR API instead.`,
    );
  }

  // ── Full extraction (preflight passed) ──
  const renderPromises: Promise<PageRenderResult>[] = [];
  for (let p = 0; p < Math.min(pageCount, PREFETCH); p++) {
    renderPromises.push(pool.renderPage(absPath, p));
  }

  for (let pageNum = 0; pageNum < pageCount; pageNum++) {
    if (pageNum + PREFETCH < pageCount) {
      renderPromises.push(pool.renderPage(absPath, pageNum + PREFETCH));
    }

    const pageData = await renderPromises[pageNum]!;
    const { detections } = await detectLayout(layoutSession, pageData.pngBuffer, threshold);

    // ── Phase 1: Caption association (whole-page nearest-neighbor matching) ──
    const captionMap = matchCaptions(detections, pageData.textLines);

    // ── Phase 2: Build content regions ──
    const textDets = detections.filter((d) => detectionToContentType(d.label) === "text");
    const extractedTexts = textDets.map((d) =>
      matchTextInBox(pageData.textLines, { x1: d.box[0], y1: d.box[1], x2: d.box[2], y2: d.box[3] }),
    );

    let textIdx = 0;
    let imgIdx = 0;
    for (const det of detections) {
      const contentType = detectionToContentType(det.label);
      if (contentType == null) continue;

      if (contentType === "table" && enableTables) {
        const tableBox: BBox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };
        let tableMarkdown = "";
        try {
          const slanet = await getSlanetSession();
          tableMarkdown = await recognizeTableSlanet(slanet, pageData.pngBuffer, tableBox, pageData.textLines);
        } catch (err) {
          console.warn(`[LocalExtractor] SLANet failed on p${pageNum}: ${(err as Error).message?.slice(0, 100)}`);
        }

        if (tableMarkdown.includes("|") && tableMarkdown.includes("---")) {
          const caption = captionMap.get(det) ?? null;
          allRegions.push({ type: "table", pageNum, content: tableMarkdown, caption, imagePath: null });
          totalChars += tableMarkdown.length;
        } else {
          // SLANet found no structure → Layout false positive, treat as text
          const rawText = matchTextInBox(pageData.textLines, tableBox);
          if (rawText.trim().length > 0) {
            allRegions.push({ type: "text", pageNum, content: rawText, caption: null, imagePath: null });
            totalChars += rawText.length;
          }
        }
      } else if (contentType === "image") {
        const imgPath = await extractImage(
          pageData.pngBuffer,
          { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] },
          contentHash,
          pageNum,
          imgIdx++,
        );
        if (imgPath != null) {
          const caption = captionMap.get(det) ?? null;
          allRegions.push({
            type: "image",
            pageNum,
            content: caption ?? "",
            caption,
            imagePath: imgPath,
          });
        }
      } else {
        const text = extractedTexts[textIdx++] ?? "";
        const caption = det.label === "Title" || det.label === "Section-header" ? text.slice(0, 200) : null;
        allRegions.push({ type: "text", pageNum, content: text, caption, imagePath: null });
        totalChars += text.length;
      }
    }
  }

  // Post-process: cross-page table merging → watermarks → empty regions → duplicates → abstract
  const merged = mergeCrossPageTables(allRegions);
  return postProcessRegions(merged, pageCount);
}
