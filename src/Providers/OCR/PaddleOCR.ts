import { ZERO_BBOX, type ContentRegion, type ObjectType } from "@/Types/Retrieval";
import { markdownToRegions } from "@/Lib/MarkdownToRegions";
import type { PagePrunedResult, ParsingBlock } from "@/Types/PaddleOCR";
import { restructureResponseSchema } from "@/Types/PaddleOCR";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import type { OcrAdapter } from "./types";
import { mkdirSync, existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { log } from "@/Lib/Logger";

export const adapter: OcrAdapter<"paddleocr"> = {
  parse(config, pdfPath, options) {
    return parsePdfWithPaddleOcr(config.serviceUrl, config.token, pdfPath, options?.skipImages);
  },
};

/**
 * Parse a PDF via PaddleOCR sync service.
 * Single call to /restructure-pages with base64 PDF → restructured per-page results
 * (infer + cross-page table merge + title leveling in one step).
 */
export async function parsePdfWithPaddleOcr(
  serviceUrl: string,
  token: string,
  pdfPath: string,
  skipImages?: boolean,
): Promise<ContentRegion[]> {
  const pages = await withRetry(() => callRestructurePages(serviceUrl, token, pdfPath), {
    label: "OCR restructure",
    attempts: 2,
    baseDelayMs: 2000,
    shouldRetry: (err) => {
      const msg = err.message;
      return !(msg.includes("failed: 400") || msg.includes("failed: 500"));
    },
  });
  log.debug({ module: "PaddleOCR" }, `Parsed ${pages.length} pages`);

  // Prefer markdown output (already paragraph-merged by PaddleOCR)
  const fullMarkdown = pages.map((p) => p.markdownText).join("\n\n");
  if (fullMarkdown.trim().length > 0) {
    // Save images for markdown image references (skip when skipImages)
    const imageMap = new Map<string, string>();
    if (!skipImages) {
      const mediaDir = deriveMediaDir(pdfPath);
      for (const [pageNum, page] of pages.entries()) {
        const localImages = await saveImages(page.images, mediaDir, pageNum);
        for (const [ref, path] of localImages) imageMap.set(ref, path);
      }
    }
    const regions = markdownToRegions(fullMarkdown, imageMap);
    log.debug({ module: "PaddleOCR" }, `${regions.length} regions from markdown`);
    return regions;
  }

  // Fallback: structured block parsing
  const regions = await convertToRegions(pages, pdfPath, skipImages);
  log.debug({ module: "PaddleOCR" }, `Extracted ${regions.length} regions`);
  return regions;
}

// --- PaddleOCR Sync API ---

interface PageResult {
  prunedResult: PagePrunedResult;
  markdownText: string;
  images: Record<string, string>;
}

async function callRestructurePages(serviceUrl: string, token: string, pdfPath: string): Promise<PageResult[]> {
  const fileBytes = await readFile(pdfPath);
  const fileData = fileBytes.toString("base64");

  const response = await http.fetch(`${serviceUrl}/restructure-pages`, {
    method: "POST",
    headers: {
      Authorization: `token ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      file: fileData,
      fileType: 0,
    }),
    timeout: 120_000,
  });

  if (!response.ok) {
    throw new Error(`OCR restructure failed: ${response.status} ${await response.text()}`);
  }

  const data = restructureResponseSchema.parse(await response.json());
  if (data.errorCode !== 0) {
    throw new Error(`OCR restructure error: ${data.errorMsg}`);
  }

  return data.result.layoutParsingResults.map((layout) => ({
    prunedResult: layout.prunedResult,
    markdownText: layout.markdown.text,
    images: layout.markdown.images,
  }));
}

// --- Block → ContentRegion Conversion ---

async function convertToRegions(pages: PageResult[], pdfPath: string, skipImages?: boolean): Promise<ContentRegion[]> {
  const mediaDir = skipImages ? "" : deriveMediaDir(pdfPath);
  const regions: ContentRegion[] = [];

  for (const [pageNum, page] of pages.entries()) {
    const localImages = skipImages ? new Map<string, string>() : await saveImages(page.images, mediaDir, pageNum);
    const pageRegions = parseBlocksForPage(page.prunedResult, localImages, pageNum);
    regions.push(...pageRegions);
  }

  return regions;
}

/** Convert prunedResult blocks into ContentRegions with caption attachment */
function parseBlocksForPage(
  prunedResult: PagePrunedResult,
  localImages: Map<string, string>,
  pageNum: number,
): ContentRegion[] {
  const blocks = prunedResult.parsing_res_list;
  const regions: ContentRegion[] = [];
  let pendingCaption: string | null = null;

  for (const block of blocks) {
    if (block.block_label === "figure_title") {
      const caption = block.block_content.trim();
      if (caption.length === 0) continue;
      const prev = regions[regions.length - 1];
      if (prev !== undefined && isVisualType(prev.type)) {
        prev.caption = caption;
      } else {
        pendingCaption = caption;
      }
      continue;
    }

    const objType = blockLabelToType(block.block_label);
    if (objType === null) continue;

    const content = block.block_content.trim();
    if (content.length === 0 && objType !== "image" && objType !== "chart") continue;

    const imagePath = isVisualType(objType) ? findImageForBlock(block, localImages) : null;

    let caption: string | null = null;
    if (pendingCaption !== null && isVisualType(objType)) {
      caption = pendingCaption;
      pendingCaption = null;
    }

    const [bx1, by1, bx2, by2] = block.block_bbox;
    regions.push({
      type: objType,
      pageNum,
      content,
      caption,
      imagePath,
      bbox: { x1: bx1, y1: by1, x2: bx2, y2: by2 },
      layoutLabel: block.block_label,
      lines: [],
    });
  }

  if (pendingCaption !== null) {
    regions.push({
      type: "text",
      pageNum,
      content: pendingCaption,
      caption: null,
      imagePath: null,
      bbox: ZERO_BBOX,
      layoutLabel: "figure_title",
      lines: [],
    });
  }

  return regions;
}

const warnedLabels = new Set<string>();
function warnUnknownLabel(label: string): void {
  if (warnedLabels.has(label)) return;
  warnedLabels.add(label);
  log.warn({ module: "PaddleOCR" }, `Unknown block label: ${label}`);
}

function blockLabelToType(label: string): ObjectType | null {
  switch (label) {
    case "reference_content":
      return null; // skip references — clutter RAG retrieval
    case "text":
    case "abstract":
    case "aside_text":
    case "footnote":
    case "footer":
    case "header":
    case "number":
    case "formula_number":
    case "algorithm":
    case "display_formula":
    case "inline_formula":
    case "paragraph_title":
    case "doc_title":
      return "text";
    case "table":
      return "table";
    case "chart":
      return "chart";
    case "image":
      return "image";
    case "figure_title":
    case "header_image":
    case "footer_image":
      return null;
    case "vision_footnote":
      return "text";
    default:
      warnUnknownLabel(label);
      return "text";
  }
}

function isVisualType(type: ObjectType): boolean {
  return type === "image" || type === "chart" || type === "table";
}

function findImageForBlock(block: ParsingBlock, localImages: Map<string, string>): string | null {
  const [x1, y1, x2, y2] = block.block_bbox;
  const bboxPattern = `_${x1}_${y1}_${x2}_${y2}`;
  for (const [ref, localPath] of localImages) {
    if (ref.includes(bboxPattern)) return localPath;
  }
  return null;
}

// --- Image Handling ---

async function saveImages(
  imageMap: Record<string, string>,
  mediaDir: string,
  pageNum: number,
): Promise<Map<string, string>> {
  const localImages = new Map<string, string>();
  if (Object.keys(imageMap).length === 0) return localImages;

  if (!existsSync(mediaDir)) {
    mkdirSync(mediaDir, { recursive: true });
  }

  for (const [refPath, value] of Object.entries(imageMap)) {
    const safeName = refPath.replace(/[/\\:]/g, "_");
    const localPath = `${mediaDir}/page${pageNum}_${safeName}`;

    try {
      if (value.startsWith("http")) {
        await withRetry(
          async () => {
            const imgResponse = await http.fetch(value, { timeout: 15_000 });
            if (!imgResponse.ok) {
              throw new Error(`[PaddleOCR] Image download failed: ${value} (${imgResponse.status})`);
            }
            await writeFile(localPath, Buffer.from(await imgResponse.arrayBuffer()));
          },
          { label: `image download ${refPath}`, attempts: 3, baseDelayMs: 1000 },
        );
        localImages.set(refPath, localPath);
      } else {
        await writeFile(localPath, Buffer.from(value, "base64"));
        localImages.set(refPath, localPath);
      }
    } catch (err) {
      // Skip failed images — don't interrupt the entire paper's OCR
      log.warn({ module: "PaddleOCR" }, `Image save failed for ${refPath}, skipping: ${(err as Error).message}`);
    }
  }

  return localImages;
}

function deriveMediaDir(pdfPath: string): string {
  const baseName = basename(pdfPath).replace(/\.pdf$/i, "");
  return join(process.cwd(), "data", "media", baseName);
}
