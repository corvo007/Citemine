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

import type { ContentRegion, TextLine } from "@/Types/Retrieval";
import { getLayoutSession, getSlanetSession } from "@/Lib/OnnxSessionManager";
import { detectLayout, type Detection } from "./LayoutDetector";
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
    if (d.label === "Picture") pictures.push(d);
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

  // Clamp to image boundaries
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width ?? 1;
  const imgH = meta.height ?? 1;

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

// ── Caption Association ────────────────────────────────────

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

    // ── Phase 1: Remove overlapping detections + merge adjacent Pictures ──
    const deoverlapped = removeOverlappingDetections(detections);
    const mergedDetections = mergePictureDetections(deoverlapped);

    // ── Phase 2: Caption association (whole-page nearest-neighbor matching) ──
    const captionMap = matchCaptions(mergedDetections, pageData.textLines);

    // ── Phase 3: Build content regions ──
    let imgIdx = 0;
    for (const det of mergedDetections) {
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

        const detBbox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };
        const matchedLines = matchTextLinesInBox(pageData.textLines, tableBox);
        if (tableMarkdown.includes("|") && tableMarkdown.includes("---")) {
          const caption = captionMap.get(det) ?? null;
          allRegions.push({
            type: "table",
            pageNum,
            content: tableMarkdown,
            caption,
            imagePath: null,
            bbox: detBbox,
            layoutLabel: det.label,
            lines: matchedLines,
          });
          totalChars += tableMarkdown.length;
        } else {
          const rawText = matchedLines.map((l) => l.text).join(" ");
          if (rawText.trim().length > 0) {
            allRegions.push({
              type: "text",
              pageNum,
              content: rawText,
              caption: null,
              imagePath: null,
              bbox: detBbox,
              layoutLabel: det.label,
              lines: matchedLines,
            });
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
            bbox: { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] },
            layoutLabel: det.label,
            lines: [],
          });
        }
      } else {
        const detBbox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };
        const matchedLines = matchTextLinesInBox(pageData.textLines, detBbox);
        const text = matchedLines.map((l) => l.text).join(" ");
        const caption = det.label === "Title" || det.label === "Section-header" ? text.slice(0, 200) : null;
        allRegions.push({
          type: "text",
          pageNum,
          content: text,
          caption,
          imagePath: null,
          bbox: detBbox,
          layoutLabel: det.label,
          lines: matchedLines,
        });
        totalChars += text.length;
      }
    }
  }

  // Post-process: cross-page table merging → MinerU para_split → text assembly → filtering
  const merged = mergeCrossPageTables(allRegions);
  // Use first page's image width as default page width for para_split ratio calculations
  const firstPage = await renderPromises[0];
  const pageWidth = firstPage?.width ?? 1000;
  return postProcessRegions(merged, pageCount, pageWidth);
}
