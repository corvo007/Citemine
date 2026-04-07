import { ZERO_BBOX, type ContentRegion, type ObjectType } from "@/Types/Retrieval";
import { markdownToRegions } from "@/Lib/MarkdownToRegions";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import type { OcrAdapter } from "./types";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { z } from "zod";
import { log } from "@/Lib/Logger";

export const adapter: OcrAdapter<"glm_ocr"> = {
  parse(config, pdfPath, options) {
    return parsePdfWithGlmOcr(config.apiKey, pdfPath, config.timeoutMs, options?.skipImages);
  },
};

const API_URL = "https://api.z.ai/api/paas/v4/layout_parsing";

// --- Zod schemas ---

const layoutElementSchema = z
  .object({
    index: z.number(),
    label: z.enum(["text", "table", "image", "formula"]),
    native_label: z.string().optional(),
    content: z.string().default(""),
    bbox_2d: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    height: z.number().optional(),
    width: z.number().optional(),
  })
  .passthrough();

type LayoutElement = z.infer<typeof layoutElementSchema>;

const glmOcrResponseSchema = z
  .object({
    id: z.string(),
    model: z.string(),
    md_results: z.string().optional(),
    layout_details: z.array(z.array(layoutElementSchema)).default([]),
  })
  .passthrough();

/**
 * Parse a PDF via Zhipu GLM-OCR cloud API.
 * Returns ContentRegions with:
 *   - text: body paragraphs, titles, abstracts, footnotes (reference_content filtered out)
 *   - table: HTML with rowspan/colspan
 *   - image/chart: downloaded crop image + caption attached
 *   - formula mapped to text with LaTeX content
 */
export async function parsePdfWithGlmOcr(
  apiKey: string,
  pdfPath: string,
  timeoutMs: number,
  skipImages?: boolean,
): Promise<ContentRegion[]> {
  const result = await withRetry(() => callGlmOcr(apiKey, pdfPath, timeoutMs), {
    label: "GLM-OCR parse",
    attempts: 2,
    baseDelayMs: 2000,
    shouldRetry: (err) => {
      const msg = err.message;
      return !(msg.includes("failed: 400") || msg.includes("failed: 401"));
    },
  });

  // Prefer markdown output (already paragraph-merged by the API)
  if (result.markdown != null) {
    const regions = markdownToRegions(result.markdown, new Map());
    log.debug({ module: "GLM-OCR" }, `${regions.length} regions from markdown (${basename(pdfPath)})`);
    return regions;
  }

  // Fallback: structured layout_details
  log.debug({ module: "GLM-OCR" }, `Parsed ${result.pages.length} pages from ${basename(pdfPath)}`);
  const regions = await convertToRegions(result.pages, pdfPath, skipImages);
  log.debug({ module: "GLM-OCR" }, `Extracted ${regions.length} regions`);
  return regions;
}

// --- API call ---

interface PageElements {
  pageNum: number;
  elements: LayoutElement[];
}

interface GlmOcrResult {
  markdown: string | null;
  pages: PageElements[];
}

async function callGlmOcr(apiKey: string, pdfPath: string, timeoutMs: number): Promise<GlmOcrResult> {
  const fileBytes = await readFile(pdfPath);
  // API requires data URI prefix to identify file type
  const fileData = "data:application/pdf;base64," + fileBytes.toString("base64");

  const response = await http.fetch(API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "glm-ocr",
      file: fileData,
      return_crop_images: true,
    }),
    timeout: timeoutMs,
  });

  if (!response.ok) {
    throw new Error(`GLM-OCR parse failed: ${response.status} ${await response.text()}`);
  }

  const data = glmOcrResponseSchema.parse(await response.json());

  // Return markdown if available (preferred), plus structured pages as fallback
  const markdown = data.md_results != null && data.md_results.length > 0 ? data.md_results : null;
  const pages =
    data.layout_details.length > 0 ? data.layout_details.map((elements, i) => ({ pageNum: i, elements })) : [];

  if (markdown == null && pages.length === 0) {
    throw new Error("[GLM-OCR] Response contains neither md_results nor layout_details");
  }

  return { markdown, pages };
}

// --- Conversion ---

// native_labels to skip entirely (references clutter RAG retrieval)
const SKIP_NATIVE_LABELS = new Set(["reference_content", "header_image", "vision_footnote"]);

async function convertToRegions(
  pages: PageElements[],
  pdfPath: string,
  skipImages?: boolean,
): Promise<ContentRegion[]> {
  const mediaDir = deriveMediaDir(pdfPath);
  const regions: ContentRegion[] = [];

  for (const page of pages) {
    let pendingCaption: string | null = null;

    for (const el of page.elements) {
      const nativeLabel = el.native_label ?? "";

      // figure_title / table_title → attach as caption to previous visual or next visual
      if (nativeLabel === "figure_title" || nativeLabel === "table_title") {
        const caption = el.content.trim();
        if (caption.length === 0) continue;
        const prev = regions[regions.length - 1];
        if (prev !== undefined && isVisualType(prev.type)) {
          prev.caption = caption;
        } else {
          pendingCaption = caption;
        }
        continue;
      }

      // Skip noise labels
      if (SKIP_NATIVE_LABELS.has(nativeLabel)) continue;

      const objType = labelToType(el.label, nativeLabel);
      const content = el.content.trim();
      if (content.length === 0 && !isVisualType(objType)) continue;

      let imagePath: string | null = null;
      if (!skipImages && isVisualType(objType) && content.startsWith("http")) {
        imagePath = await downloadImage(content, mediaDir, page.pageNum, el.index);
      }

      let caption: string | null = null;
      if (pendingCaption !== null && isVisualType(objType)) {
        caption = pendingCaption;
        pendingCaption = null;
      }

      const bbox =
        el.bbox_2d != null ? { x1: el.bbox_2d[0], y1: el.bbox_2d[1], x2: el.bbox_2d[2], y2: el.bbox_2d[3] } : ZERO_BBOX;
      regions.push({
        type: objType,
        pageNum: page.pageNum,
        content: imagePath != null ? "" : content,
        caption,
        imagePath,
        bbox,
        layoutLabel: el.native_label ?? el.label,
        lines: [],
      });
    }

    // Orphaned caption with no following visual → emit as text
    if (pendingCaption !== null) {
      regions.push({
        type: "text",
        pageNum: page.pageNum,
        content: pendingCaption,
        caption: null,
        imagePath: null,
        bbox: ZERO_BBOX,
        layoutLabel: "text",
        lines: [],
      });
      pendingCaption = null;
    }
  }

  return regions;
}

function labelToType(label: string, nativeLabel: string): ObjectType {
  if (label === "table") return "table";
  if (label === "image") {
    return nativeLabel === "chart" ? "chart" : "image";
  }
  // formula → text (LaTeX content preserved in content field)
  return "text";
}

function isVisualType(type: ObjectType): boolean {
  return type === "image" || type === "chart" || type === "table";
}

// --- Image download ---

async function downloadImage(url: string, mediaDir: string, pageNum: number, index: number): Promise<string | null> {
  if (!existsSync(mediaDir)) mkdirSync(mediaDir, { recursive: true });

  const localPath = `${mediaDir}/page${pageNum}_${index}.png`;

  try {
    await withRetry(
      async () => {
        const resp = await http.fetch(url, { timeout: 15_000 });
        if (!resp.ok) throw new Error(`Image download failed: ${url} (${resp.status})`);
        await writeFile(localPath, Buffer.from(await resp.arrayBuffer()));
      },
      {
        label: `GLM-OCR image p${pageNum}_${index}`,
        attempts: 2,
        baseDelayMs: 1000,
        shouldRetry: (err) => !(err instanceof Error && err.name === "AbortError"),
      },
    );
    return localPath;
  } catch (err) {
    log.warn({ module: "GLM-OCR" }, `Failed to download image: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

// --- Helpers ---

function deriveMediaDir(pdfPath: string): string {
  const baseName = basename(pdfPath).replace(/\.pdf$/i, "");
  return join(process.cwd(), "data", "media", baseName);
}
