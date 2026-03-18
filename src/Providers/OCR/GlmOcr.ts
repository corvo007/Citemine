import type { ContentRegion, ObjectType } from "@/Types/Retrieval";
import { withRetry } from "@/Lib/Retry";
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { z } from "zod";

const API_URL = "https://open.bigmodel.cn/api/paas/v4/layout_parsing";

// --- Zod schemas for GLM-OCR API response ---

const layoutElementSchema = z
  .object({
    index: z.number(),
    label: z.enum(["text", "table", "image", "formula"]),
    content: z.string().default(""),
    bbox_2d: z.array(z.number()).length(4).optional(),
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
 * Sync call: POST base64 PDF → structured layout_details per page.
 * When layout_details is empty, falls back to md_results (markdown).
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
  const fileData = fileBytes.toString("base64");

  const response = await fetch(API_URL, {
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
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`GLM-OCR parse failed: ${response.status} ${await response.text()}`);
  }

  const data = glmOcrResponseSchema.parse(await response.json());

  // layout_details is page[][element] — prefer structured output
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

async function convertToRegions(pages: PageElements[], pdfPath: string): Promise<ContentRegion[]> {
  const mediaDir = deriveMediaDir(pdfPath);
  const regions: ContentRegion[] = [];

  for (const page of pages) {
    for (const el of page.elements) {
      const objType = labelToType(el.label);
      const content = el.content.trim();
      if (content.length === 0 && objType !== "image") continue;

      let imagePath: string | null = null;
      if (el.label === "image" && content.startsWith("http")) {
        imagePath = await downloadImage(content, mediaDir, page.pageNum, el.index);
      }

      regions.push({
        type: objType,
        pageNum: page.pageNum,
        content: el.label === "image" && imagePath != null ? "" : content,
        caption: null,
        imagePath,
      });
    }
  }

  return regions;
}

function labelToType(label: string): ObjectType {
  switch (label) {
    case "text":
    case "formula":
      return "text";
    case "table":
      return "table";
    case "image":
      return "image";
    default:
      return "text";
  }
}

// --- Image download ---

async function downloadImage(url: string, mediaDir: string, pageNum: number, index: number): Promise<string | null> {
  if (!existsSync(mediaDir)) mkdirSync(mediaDir, { recursive: true });

  const localPath = `${mediaDir}/page${pageNum}_${index}.png`;

  try {
    await withRetry(
      async () => {
        const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        if (!resp.ok) throw new Error(`Image download failed: ${url} (${resp.status})`);
        await writeFile(localPath, Buffer.from(await resp.arrayBuffer()));
      },
      { label: `GLM-OCR image p${pageNum}_${index}`, attempts: 2, baseDelayMs: 1000 },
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
  return `data/media/${baseName}`;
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
