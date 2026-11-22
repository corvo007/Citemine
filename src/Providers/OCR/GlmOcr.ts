import type { ContentRegion } from "@/Types/Retrieval";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { annotateWithMetadata } from "@/Providers/OCR/OcrMetadataAnnotator";
import { isNonEvidenceLayoutLabel } from "./LayoutLabels";
import { querySelectorAllAttr } from "@/Lib/Html/HtmlParser";
import { postProcessOnlineRegions } from "./PostProcessor";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import type { OcrAdapter } from "./Types";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { DATA_DIR } from "@/DB/Client";
import { mkdirSync, existsSync } from "node:fs";
import { z } from "zod";
import { log } from "@/Lib/Logger";
import { responseError } from "@/Lib/Errors/ResponseError";

export const adapter: OcrAdapter<"glm_ocr"> = {
  parse(config, pdfPath, options) {
    return parsePdfWithGlmOcr(config.apiKey, pdfPath, config.timeoutMs, options?.skipImages, options?.signal);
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
 *   - text: body paragraphs, titles, abstracts, footnotes (text labelled as never evidence dropped, LayoutLabels)
 *   - table: HTML with rowspan/colspan
 *   - image/chart: downloaded crop image + caption attached
 *   - formula mapped to text with LaTeX content
 */
export async function parsePdfWithGlmOcr(
  apiKey: string,
  pdfPath: string,
  timeoutMs: number,
  skipImages?: boolean,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  const result = await withRetry(() => callGlmOcr(apiKey, pdfPath, timeoutMs, signal), {
    label: "GLM-OCR parse",
    attempts: 2,
    baseDelayMs: 2000,
    signal,
    shouldRetry: (err) => {
      if (err.name === "AbortError") return false;
      const msg = err.message;
      return !(msg.includes("failed: 400") || msg.includes("failed: 401"));
    },
  });

  if (result.markdown == null) {
    throw new Error("[GLM-OCR] API returned no markdown (md_results is null)");
  }

  // Download images from markdown and build imageMap
  const imageMap = new Map<string, string>();
  if (skipImages !== true) {
    const mediaDir = deriveMediaDir(pdfPath);
    // Extract HTML <img src> URLs via linkedom + Markdown ![](url) via regex
    const htmlUrls = querySelectorAllAttr(result.markdown, "img[src]", "src");
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const mdUrls = [...result.markdown.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]!);
    const allUrls = [...new Set([...htmlUrls, ...mdUrls])];
    for (const [i, url] of allUrls.entries()) {
      if (!url.startsWith("http")) continue;
      const localPath = await downloadImage(url, mediaDir, 0, i);
      if (localPath !== null) {
        imageMap.set(url, localPath);
      }
    }
  }

  let regions = markdownToRegions(result.markdown, imageMap);

  // Annotate with metadata: pageNum + dropping text labelled as never evidence
  const anchors: Array<{ page: number; text: string }> = [];
  const nonEvidenceTexts = new Set<string>();
  for (const page of result.pages) {
    let firstText: string | null = null;
    for (const el of page.elements) {
      const nativeLabel = el.native_label ?? "";
      // Still a page anchor: pages are placed before labelled text is dropped.
      if (isNonEvidenceLayoutLabel(nativeLabel, page.pageNum)) nonEvidenceTexts.add(el.content);
      if (
        firstText === null &&
        nativeLabel !== "header_image" &&
        nativeLabel !== "vision_footnote" &&
        el.content.trim().length > 10
      ) {
        firstText = el.content;
      }
    }
    if (firstText !== null) anchors.push({ page: page.pageNum, text: firstText });
  }

  regions = annotateWithMetadata(regions, result.markdown, anchors, nonEvidenceTexts, result.pages.length);

  regions = postProcessOnlineRegions(regions, Math.max(1, result.pages.length));
  log.debug(
    { module: "GLM-OCR" },
    `${regions.length} regions from ${result.pages.length} pages (${basename(pdfPath)})`,
  );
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

async function callGlmOcr(
  apiKey: string,
  pdfPath: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<GlmOcrResult> {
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
    signal,
  });

  if (!response.ok) {
    throw await responseError("GLM-OCR parse failed", response);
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
  return join(DATA_DIR, "media", baseName);
}
