import type { ContentRegion } from "@/Types/Retrieval";
import type { PagePrunedResult } from "@/Types/PaddleOCR";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { annotateWithMetadata } from "@/Providers/OCR/OcrMetadataAnnotator";
import { isNonEvidenceLayoutLabel } from "./LayoutLabels";
import { postProcessOnlineRegions } from "./PostProcessor";
import { restructureResponseSchema } from "@/Types/PaddleOCR";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import type { OcrAdapter } from "./Types";
import { mkdirSync, existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";

export const adapter: OcrAdapter<"paddleocr"> = {
  parse(config, pdfPath, options) {
    return parsePdfWithPaddleOcr(
      config.serviceUrl,
      config.token,
      pdfPath,
      config.timeoutMs,
      options?.skipImages,
      options?.signal,
    );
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
  timeoutMs: number,
  skipImages?: boolean,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  const pages = await withRetry(() => callRestructurePages(serviceUrl, token, pdfPath, timeoutMs, signal), {
    label: "OCR restructure",
    attempts: 2,
    baseDelayMs: 2000,
    signal,
    shouldRetry: (err) => {
      if (err.name === "AbortError") return false;
      const msg = err.message;
      return !(msg.includes("failed: 400") || msg.includes("failed: 500"));
    },
  });
  log.debug({ module: "PaddleOCR" }, `Parsed ${pages.length} pages`);

  const fullMarkdown = pages.map((p) => p.markdownText).join("\n\n");
  if (fullMarkdown.trim().length === 0) {
    throw new Error("[PaddleOCR] API returned empty markdown");
  }

  // Save images for markdown image references
  const imageMap = new Map<string, string>();
  if (skipImages !== true) {
    const mediaDir = deriveMediaDir(pdfPath);
    for (const [pageNum, page] of pages.entries()) {
      const localImages = await saveImages(page.images, mediaDir, pageNum);
      for (const [ref, path] of localImages) imageMap.set(ref, path);
    }
  }

  let regions = markdownToRegions(fullMarkdown, imageMap);

  // Annotate with metadata: pageNum + dropping text labelled as never evidence
  const anchors: Array<{ page: number; text: string }> = [];
  const nonEvidenceTexts = new Set<string>();
  for (const [pageNum, page] of pages.entries()) {
    let firstText: string | null = null;
    for (const block of page.prunedResult.parsing_res_list) {
      // Still a page anchor: pages are placed before labelled text is dropped.
      if (isNonEvidenceLayoutLabel(block.block_label, pageNum)) nonEvidenceTexts.add(block.block_content);
      if (
        firstText === null &&
        block.block_label !== "header" &&
        block.block_label !== "footer" &&
        block.block_label !== "header_image" &&
        block.block_label !== "footer_image" &&
        block.block_content.trim().length > 10
      ) {
        firstText = block.block_content;
      }
    }
    if (firstText !== null) anchors.push({ page: pageNum, text: firstText });
  }

  regions = annotateWithMetadata(regions, fullMarkdown, anchors, nonEvidenceTexts, pages.length);

  regions = postProcessOnlineRegions(regions, pages.length);
  log.debug({ module: "PaddleOCR" }, `${regions.length} regions from ${pages.length} pages`);
  return regions;
}

// --- PaddleOCR Sync API ---

interface PageResult {
  prunedResult: PagePrunedResult;
  markdownText: string;
  images: Record<string, string>;
}

async function callRestructurePages(
  serviceUrl: string,
  token: string,
  pdfPath: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<PageResult[]> {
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
    timeout: timeoutMs,
    signal,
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
  return join(DATA_DIR, "media", baseName);
}
