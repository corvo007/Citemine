import type { ContentRegion } from "@/Types/Retrieval";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { annotateWithMetadata } from "@/Providers/OCR/OcrMetadataAnnotator";
import { postProcessOnlineRegions } from "./PostProcessor";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import type { OcrAdapter } from "./Types";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { DATA_DIR } from "@/DB/Client";
import { mkdirSync, existsSync } from "node:fs";
import { unzipSync } from "fflate";
import { z } from "zod";
import { log } from "@/Lib/Logger";
import { responseError } from "@/Lib/Errors/ResponseError";

export const adapter: OcrAdapter<"mineru"> = {
  parse(config, pdfPath, options) {
    return parsePdfWithMineru(
      pdfPath,
      config.token,
      config.modelVersion,
      config.apiUrl,
      options?.skipImages,
      options?.signal,
    );
  },
};

const POLL_INTERVAL_MS = 3000;
const MAX_POLL_ATTEMPTS = 60; // 3s * 60 = 3 minutes max wait

// --- MinerU API Zod Schemas ---

const extractResultSchema = z
  .object({
    file_name: z.string(),
    state: z.enum(["done", "pending", "running", "failed", "converting", "waiting-file"]),
    full_zip_url: z.string().optional(),
    err_msg: z.string().optional(),
  })
  .passthrough();

type ExtractResult = z.infer<typeof extractResultSchema>;

const batchUploadDataSchema = z
  .object({
    batch_id: z.string(),
    file_urls: z.array(z.string()),
  })
  .passthrough();

type BatchUploadData = z.infer<typeof batchUploadDataSchema>;

const batchUploadResponseSchema = z
  .object({
    code: z.number(),
    msg: z.string(),
    data: batchUploadDataSchema,
  })
  .passthrough();

const batchResultResponseSchema = z
  .object({
    code: z.number(),
    msg: z.string(),
    data: z
      .object({
        batch_id: z.string(),
        extract_result: z.array(extractResultSchema),
      })
      .passthrough(),
  })
  .passthrough();

/**
 * Parse a PDF via MinerU cloud API (async: upload → poll → download results).
 * Used as fallback when PaddleOCR fails.
 */
export async function parsePdfWithMineru(
  pdfPath: string,
  token: string,
  modelVersion: string,
  apiUrl: string = "https://mineru.net/api/v4",
  skipImages?: boolean,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  // 1. Request upload URL
  const { batch_id, file_urls } = await requestUploadUrl(apiUrl, token, pdfPath, modelVersion);
  const uploadUrl = file_urls[0];
  if (uploadUrl === undefined) {
    throw new Error("[MinerU] No upload URL returned");
  }

  // 2. Upload PDF binary
  await uploadFile(uploadUrl, pdfPath, signal);
  log.debug({ module: "MinerU" }, `Uploaded ${pdfPath}, batch_id=${batch_id}`);

  // 3. Poll for completion
  const result = await pollUntilDone(apiUrl, token, batch_id, signal);
  if (result.full_zip_url === undefined) {
    throw new Error("[MinerU] No zip URL in completed result");
  }

  // 4. Download ZIP and extract markdown + images + metadata
  const { markdown, imageMap, metadata } = await downloadAndExtractMarkdown(result.full_zip_url, pdfPath, signal);
  log.debug(
    { module: "MinerU" },
    `Got ${markdown.length} chars markdown, ${imageMap.size} images, ${metadata.pageCount} pages`,
  );

  // 5. Convert markdown to ContentRegion[]
  let regions = markdownToRegions(markdown, skipImages === true ? new Map() : imageMap);

  // 6. Annotate with metadata: pageNum + reference_list filtering
  if (metadata.pageCount > 0) {
    regions = annotateWithMetadata(regions, markdown, metadata.anchors, metadata.refSnippets, metadata.pageCount);
  }

  regions = postProcessOnlineRegions(regions, Math.max(1, metadata.pageCount));
  log.debug({ module: "MinerU" }, `${regions.length} regions from ${metadata.pageCount} pages`);
  return regions;
}

// --- API Calls ---

async function requestUploadUrl(
  apiUrl: string,
  token: string,
  pdfPath: string,
  modelVersion: string,
): Promise<BatchUploadData> {
  const fileName = basename(pdfPath);

  const response = await http.fetch(`${apiUrl}/file-urls/batch`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      files: [{ name: fileName }],
      model_version: modelVersion,
    }),
    timeout: 15_000,
  });

  if (!response.ok) {
    throw await responseError("[MinerU] Upload URL request failed", response);
  }

  const data = batchUploadResponseSchema.parse(await response.json());
  if (data.code !== 0) {
    throw new Error(`[MinerU] API error: ${data.msg}`);
  }

  return data.data;
}

/** A PUT to the signed URL is idempotent, so a dropped connection is retried (11-10: one RemoteProtocolError). */
async function uploadFile(uploadUrl: string, pdfPath: string, signal?: AbortSignal): Promise<void> {
  const fileBytes = await readFile(pdfPath);
  await withRetry(
    async () => {
      const response = await http.fetch(uploadUrl, { method: "PUT", body: fileBytes, timeout: 60_000, signal });
      if (!response.ok) throw new Error(`[MinerU] File upload failed: ${response.status}`);
    },
    { label: "MinerU upload", attempts: 3, baseDelayMs: 2000, signal },
  );
}

async function pollUntilDone(
  apiUrl: string,
  token: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<ExtractResult> {
  for (let i = 0; i < MAX_POLL_ATTEMPTS; i++) {
    if (signal?.aborted === true) {
      const err = new Error("MinerU polling aborted");
      err.name = "AbortError";
      throw err;
    }
    const response = await http.fetch(`${apiUrl}/extract-results/batch/${batchId}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15_000,
    });

    if (!response.ok) {
      throw new Error(`[MinerU] Poll failed: ${response.status}`);
    }

    const data = batchResultResponseSchema.parse(await response.json());
    if (data.code !== 0) {
      throw new Error(`[MinerU] Poll API error: ${data.msg}`);
    }

    const result = data.data.extract_result[0];
    if (result === undefined) {
      throw new Error("[MinerU] No extraction result in response");
    }

    if (result.state === "done") {
      return result;
    }

    if (result.state === "failed") {
      throw new Error(`[MinerU] Parsing failed: ${result.err_msg ?? "unknown"}`);
    }

    // Still processing — wait before next poll
    await sleep(POLL_INTERVAL_MS);
  }

  throw new Error(`[MinerU] Polling timed out after ${(MAX_POLL_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s`);
}

// --- ZIP Extraction (Markdown-first) ---

const contentItemSchema = z.object({ content: z.string().optional() }).passthrough();

const contentObjectSchema = z
  .object({
    paragraph_content: z.array(contentItemSchema).optional(),
    title_content: z.array(contentItemSchema).optional(),
    page_header_content: z.array(contentItemSchema).optional(),
    page_footer_content: z.array(contentItemSchema).optional(),
    page_number_content: z.array(contentItemSchema).optional(),
    list_type: z.string().optional(),
    list_items: z.array(z.object({ item_content: z.array(contentItemSchema).optional() }).passthrough()).optional(),
  })
  .passthrough();

const contentListV2ElementSchema = z
  .object({
    type: z.string(),
    content: contentObjectSchema,
    bbox: z.array(z.number()).optional(),
  })
  .passthrough();

/** One array of elements per page, in page order (06-03 to 11-10 this was read as an object keyed by page, so every
 * parse failed and MinerU output had no page numbers and kept its reference lists). */
const contentListV2Schema = z.array(z.array(contentListV2ElementSchema));

type ContentListV2Element = z.infer<typeof contentListV2ElementSchema>;

interface ZipMetadata {
  pageCount: number;
  anchors: Array<{ page: number; text: string }>;
  refSnippets: Set<string>;
}

interface ZipMarkdownResult {
  markdown: string;
  imageMap: Map<string, string>;
  metadata: ZipMetadata;
}

function extractTextFromV2Element(el: ContentListV2Element): string {
  const c = el.content;
  for (const arr of [
    c.paragraph_content,
    c.title_content,
    c.page_header_content,
    c.page_footer_content,
    c.page_number_content,
  ]) {
    if (arr?.[0]?.content != null) return arr[0].content;
  }
  if (c.list_items?.[0]?.item_content?.[0]?.content != null) return c.list_items[0].item_content[0].content;
  return "";
}

async function downloadAndExtractMarkdown(
  zipUrl: string,
  pdfPath: string,
  signal?: AbortSignal,
): Promise<ZipMarkdownResult> {
  const zipBuffer = await withRetry(
    async () => {
      const response = await http.fetch(zipUrl, { timeout: 60_000, signal });
      if (!response.ok) throw new Error(`[MinerU] ZIP download failed: ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
    {
      label: "MinerU ZIP download",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
    },
  );

  const files = unzipSync(zipBuffer);

  // Extract images
  const pdfBase = basename(pdfPath).replace(/\.pdf$/i, "");
  const mediaDir = join(DATA_DIR, "media", pdfBase);
  const imageMap = new Map<string, string>();
  if (!existsSync(mediaDir)) mkdirSync(mediaDir, { recursive: true });

  for (const [name, data] of Object.entries(files)) {
    if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(name) && data != null && data.length > 0) {
      const safeName = basename(name);
      const localPath = join(mediaDir, safeName);
      await writeFile(localPath, data);
      imageMap.set(name, localPath);
      imageMap.set(safeName, localPath);
    }
  }

  // Find .md file (MinerU always produces one)
  const mdKey = Object.keys(files).find((name) => name.endsWith(".md"));
  if (mdKey == null) throw new Error("[MinerU] No .md file found in ZIP");
  const mdBytes = files[mdKey];
  if (mdBytes == null) throw new Error("[MinerU] .md file is empty");

  const markdown = new TextDecoder().decode(mdBytes);

  // Parse content_list_v2.json for page boundaries + reference detection
  const metadata: ZipMetadata = { pageCount: 0, anchors: [], refSnippets: new Set() };
  const clv2Key = Object.keys(files).find((n) => n.includes("content_list_v2"));
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  if (clv2Key != null && files[clv2Key] != null && files[clv2Key]!.length > 0) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const jsonStr = new TextDecoder().decode(files[clv2Key]!);
      const parsed = contentListV2Schema.safeParse(JSON.parse(jsonStr));
      if (!parsed.success) throw new Error(`schema validation failed: ${parsed.error.message.slice(0, 100)}`);
      metadata.pageCount = parsed.data.length;

      for (const [pageNum, elements] of parsed.data.entries()) {
        let firstText: string | null = null;

        for (const el of elements) {
          const c = el.content;

          // reference_list detection
          if (c.list_type === "reference_list") {
            if (c.list_items != null) {
              for (const item of c.list_items) {
                const text = item.item_content?.[0]?.content ?? "";
                if (text.length > 10) metadata.refSnippets.add(text);
              }
            }
            continue;
          }

          if (el.type === "page_header" || el.type === "page_footer" || el.type === "page_number") continue;

          if (firstText === null && (el.type === "paragraph" || el.type === "title")) {
            const text = extractTextFromV2Element(el);
            if (text.length > 10) firstText = text;
          }
        }
        if (firstText !== null) metadata.anchors.push({ page: pageNum, text: firstText });
      }
    } catch (err) {
      log.warn(
        { module: "MinerU" },
        `Failed to parse content_list_v2.json: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  return { markdown, imageMap, metadata };
}

// --- Markdown → ContentRegion[] ─────────────────────────────
//
// MinerU's Markdown is already paragraph-merged, dehyphenated, and in reading order.
// We split by sections (## headings) — each heading + following paragraphs = one region.
// Tables and images are extracted as separate regions.

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
