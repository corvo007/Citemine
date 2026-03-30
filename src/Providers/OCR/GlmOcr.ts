import type { ContentRegion, ObjectType } from "@/Types/Retrieval";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { z } from "zod";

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
export async function parsePdfWithGlmOcr(apiKey: string, pdfPath: string, timeoutMs: number): Promise<ContentRegion[]> {
  const pages = await withRetry(() => callLayoutParsing(apiKey, pdfPath, timeoutMs), {
    label: "GLM-OCR parse",
    attempts: 2,
    baseDelayMs: 2000,
    shouldRetry: (err) => {
      const msg = err.message;
      return !(msg.includes("failed: 400") || msg.includes("failed: 401"));
    },
  });

  console.log(`[GLM-OCR] Parsed ${pages.length} pages from ${basename(pdfPath)}`);

  const regions = await convertToRegions(pages, pdfPath);
  console.log(`[GLM-OCR] Extracted ${regions.length} regions`);

  return regions;
}

// --- API call ---

interface PageElements {
  pageNum: number;
  elements: LayoutElement[];
}

async function callLayoutParsing(apiKey: string, pdfPath: string, timeoutMs: number): Promise<PageElements[]> {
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

  if (data.layout_details.length > 0) {
    return data.layout_details.map((elements, i) => ({ pageNum: i, elements }));
  }

  // Fallback: parse md_results into flat text regions
  if (data.md_results != null && data.md_results.length > 0) {
    console.warn("[GLM-OCR] No layout_details, falling back to md_results");
    return [{ pageNum: 0, elements: markdownToElements(data.md_results) }];
  }

  throw new Error("[GLM-OCR] Response contains neither layout_details nor md_results");
}

// --- Conversion ---

// native_labels to skip entirely (references clutter RAG retrieval)
const SKIP_NATIVE_LABELS = new Set(["reference_content", "header_image", "vision_footnote"]);

async function convertToRegions(pages: PageElements[], pdfPath: string): Promise<ContentRegion[]> {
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
      if (isVisualType(objType) && content.startsWith("http")) {
        imagePath = await downloadImage(content, mediaDir, page.pageNum, el.index);
      }

      let caption: string | null = null;
      if (pendingCaption !== null && isVisualType(objType)) {
        caption = pendingCaption;
        pendingCaption = null;
      }

      regions.push({
        type: objType,
        pageNum: page.pageNum,
        content: imagePath != null ? "" : content,
        caption,
        imagePath,
      });
    }

    // Orphaned caption with no following visual → emit as text
    if (pendingCaption !== null) {
      regions.push({ type: "text", pageNum: page.pageNum, content: pendingCaption, caption: null, imagePath: null });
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
    console.warn(`[GLM-OCR] Failed to download image: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

// --- Helpers ---

function deriveMediaDir(pdfPath: string): string {
  const baseName = basename(pdfPath).replace(/\.pdf$/i, "");
  return join(process.cwd(), "data", "media", baseName);
}

/** Fallback: split markdown into text elements */
function markdownToElements(md: string): LayoutElement[] {
  return md
    .split(/\n{2,}/)
    .filter((block) => block.trim().length > 0)
    .map((block, i) => ({
      index: i,
      label: "text" as const,
      content: block.trim(),
    }));
}
