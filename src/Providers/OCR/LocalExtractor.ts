/* eslint-disable @typescript-eslint/no-non-null-assertion -- bbox/detection access with validated indices */
/**
 * Local PDF extraction using ONNX models (Layout Heron + TableFormer).
 * Replaces remote OCR APIs for born-digital PDFs.
 *
 * Pipeline per page:
 *   1. Render PDF page → PNG (mupdf, in-process, ~60ms)
 *   2. Layout detection → sorted regions (LayoutDetector ONNX, ~450ms)
 *   3. Batch text extraction from PDF text layer (mupdf, ~4ms)
 *   4. Table regions → TableFormer → Markdown (~1s per table)
 *   5. Assemble ContentRegion[]
 *
 * Zero Python dependency. Zero subprocess. Pure Node.js.
 */

import type { ContentRegion } from "@/Types/Retrieval";
import {
  getLayoutSession,
  getTableEncoderSession,
  getTableDecoderFirstSession,
  getTableDecoderNextSession,
} from "@/Lib/OnnxSessionManager";
import { detectLayout } from "./LayoutDetector";
import { recognizeTable } from "./TableRecognizer";
import { tryHeuristicTable } from "./HeuristicTable";
import { postProcessRegions } from "./PostProcessor";
import { getPageCount } from "@/Lib/PdfTextExtractor";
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
  const zoom = 2.0;
  const pdfBox = { x1: imageBox.x1 / zoom, y1: imageBox.y1 / zoom, x2: imageBox.x2 / zoom, y2: imageBox.y2 / zoom };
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

        // Fast path: try heuristic extraction first (<1ms)
        const heuristicResult = tryHeuristicTable(pageData.textLines, tableBox);
        if (heuristicResult != null) {
          allRegions.push({ type: "table", pageNum, content: heuristicResult, caption: null, imagePath: null });
          totalChars += heuristicResult.length;
        } else {
          // Slow path: complex table → TableFormer (~1-3s)
          try {
            const encSession = await getTableEncoderSession();
            const decFirstSession = await getTableDecoderFirstSession();
            const decNextSession = await getTableDecoderNextSession();
            const markdown = await recognizeTable(
              encSession,
              decFirstSession,
              decNextSession,
              pageData.pngBuffer,
              tableBox,
              absPath,
              pageNum,
            );
            allRegions.push({ type: "table", pageNum, content: markdown, caption: null, imagePath: null });
            totalChars += markdown.length;
          } catch {
            const rawText = matchTextInBox(pageData.textLines, tableBox);
            allRegions.push({ type: "table", pageNum, content: rawText, caption: null, imagePath: null });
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
        // Only add if image was large enough (small icons filtered out)
        if (imgPath != null) {
          // Try to find a nearby Caption detection as the image caption
          const nearbyCaption = detections.find((d) => d.label === "Caption" && Math.abs(d.box[1] - det.box[3]) < 50);
          const captionText =
            nearbyCaption != null
              ? matchTextInBox(pageData.textLines, {
                  x1: nearbyCaption.box[0],
                  y1: nearbyCaption.box[1],
                  x2: nearbyCaption.box[2],
                  y2: nearbyCaption.box[3],
                })
              : null;
          allRegions.push({
            type: "image",
            pageNum,
            content: captionText ?? "",
            caption: captionText,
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

  // Post-process: remove watermarks, empty regions, duplicates; detect abstract
  return postProcessRegions(allRegions, pageCount);
}
