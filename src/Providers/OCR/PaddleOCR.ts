import type { ContentRegion } from "@/Types/Retrieval";
import {
  jobStatusResponseSchema,
  jobSubmitResponseSchema,
  layoutParsingResponseSchema,
  type PagePrunedResult,
} from "@/Types/PaddleOCR";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { annotateWithMetadata } from "@/Providers/OCR/OcrMetadataAnnotator";
import { isNonEvidenceLayoutLabel } from "./LayoutLabels";
import { postProcessOnlineRegions } from "./PostProcessor";
import { abortableSleep, withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import type { OcrAdapter } from "./Types";
import { mkdirSync, existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { DATA_DIR } from "@/DB/Client";
import { log } from "@/Lib/Logger";
import { responseError } from "@/Lib/Errors/ResponseError";

export const adapter: OcrAdapter<"paddleocr"> = {
  parse(config, pdfPath, options) {
    return parsePdfWithPaddleOcr(config.token, pdfPath, config.timeoutMs, options?.skipImages, options?.signal);
  },
};

/**
 * Parse a PDF with PaddleOCR-VL-1.6 through AI Studio's async jobs API: upload, poll, download the JSONL of
 * per-page layout results. Any account's access token works; the per-user synchronous service only runs
 * PaddleOCR-VL-1.5 (11-10). `timeoutMs` bounds the whole job, upload to result.
 */
export async function parsePdfWithPaddleOcr(
  token: string,
  pdfPath: string,
  timeoutMs: number,
  skipImages?: boolean,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  const deadline = Date.now() + timeoutMs;
  const jobId = await withRetry(() => submitJob(token, pdfPath, signal), retryOptions("PaddleOCR submit", signal));
  log.debug({ module: "PaddleOCR" }, `Submitted ${basename(pdfPath)} as job ${jobId}`);
  const jsonUrl = await waitForJob(token, jobId, deadline, timeoutMs, signal);
  const pages = await withRetry(() => downloadResult(jsonUrl, signal), retryOptions("PaddleOCR result", signal));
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

// --- PaddleOCR AI Studio async jobs API (ai.baidu.com/ai-doc/AISTUDIO/Mml7n69e7) ---

const JOBS_URL = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs";
const MODEL = "PaddleOCR-VL-1.6";
const POLL_INTERVAL_MS = 5000;
/** The service is in mainland China: connecting alone took 44 s once (11-10). */
const REQUEST_TIMEOUT_MS = 120_000;
const TRANSFER_TIMEOUT_MS = 300_000;

interface PageResult {
  prunedResult: PagePrunedResult;
  markdownText: string;
  images: Record<string, string>;
}

/** Network failures and 5xx / 429 are retried; a refused request (bad token, file, quota) is not. */
function retryOptions(label: string, signal?: AbortSignal): Parameters<typeof withRetry>[1] {
  return {
    label,
    attempts: 3,
    baseDelayMs: 3000,
    signal,
    shouldRetry: (err) => err.name !== "AbortError" && !/failed: 4(?:0\d|1\d)\b/.test(err.message),
  };
}

async function submitJob(token: string, pdfPath: string, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([await readFile(pdfPath)], { type: "application/pdf" }), basename(pdfPath));
  form.append("model", MODEL);
  // Born-digital papers: no page rotation or unwarping; charts stay images.
  form.append(
    "optionalPayload",
    JSON.stringify({ useDocOrientationClassify: false, useDocUnwarping: false, useChartRecognition: false }),
  );
  const response = await http.fetch(JOBS_URL, {
    method: "POST",
    headers: { Authorization: `bearer ${token}` },
    body: form,
    timeout: TRANSFER_TIMEOUT_MS,
    signal,
  });
  if (!response.ok) throw await responseError("[PaddleOCR] submit failed", response);
  const body = jobSubmitResponseSchema.parse(await response.json());
  if (body.data?.jobId == null) throw new Error(`[PaddleOCR] submit refused: ${body.code} ${body.msg}`);
  return body.data.jobId;
}

async function waitForJob(
  token: string,
  jobId: string,
  deadline: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  for (;;) {
    await abortableSleep(POLL_INTERVAL_MS, signal);
    const { data } = await withRetry(
      async () => {
        const response = await http.fetch(`${JOBS_URL}/${jobId}`, {
          headers: { Authorization: `bearer ${token}` },
          timeout: REQUEST_TIMEOUT_MS,
          signal,
        });
        if (!response.ok) throw await responseError("[PaddleOCR] poll failed", response);
        return jobStatusResponseSchema.parse(await response.json());
      },
      retryOptions("PaddleOCR poll", signal),
    );
    if (data.state === "done") {
      if (data.resultUrl == null) throw new Error(`[PaddleOCR] job ${jobId} done without a result URL`);
      return data.resultUrl.jsonUrl;
    }
    if (data.state === "failed") throw new Error(`[PaddleOCR] job ${jobId} failed: ${data.errorMsg ?? ""}`);
    if (Date.now() > deadline) {
      throw new Error(`[PaddleOCR] job ${jobId} still ${data.state} after ${Math.round(timeoutMs / 1000)} s`);
    }
  }
}

/** The result is JSONL: each line one layout-parsing response for a run of pages, in page order. */
async function downloadResult(jsonUrl: string, signal?: AbortSignal): Promise<PageResult[]> {
  const response = await http.fetch(jsonUrl, { timeout: TRANSFER_TIMEOUT_MS, signal });
  if (!response.ok) throw new Error(`[PaddleOCR] result download failed: ${response.status}`);
  const lines = (await response.text()).split("\n").filter((line) => line.trim().length > 0);
  return lines.flatMap((line) => {
    const part = layoutParsingResponseSchema.parse(JSON.parse(line));
    if (part.errorCode !== 0) throw new Error(`[PaddleOCR] result error: ${part.errorMsg}`);
    return part.result.layoutParsingResults.map((layout) => ({
      prunedResult: layout.prunedResult,
      markdownText: layout.markdown.text,
      images: layout.markdown.images,
    }));
  });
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
