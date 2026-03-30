import type { ContentRegion, ObjectType } from "@/Types/Retrieval";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { unzipSync } from "fflate";
import { z } from "zod";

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

const contentListEntrySchema = z
  .object({
    type: z.string(),
    text: z.string().optional(),
    page_idx: z.number(),
    bbox: z.array(z.number()).optional(),
    img_path: z.string().optional(),
    sub_type: z.string().optional(),
    list_items: z.array(z.string()).optional(),
  })
  .passthrough();

type ContentListEntry = z.infer<typeof contentListEntrySchema>;

const contentListSchema = z.array(contentListEntrySchema);

/**
 * Parse a PDF via MinerU cloud API (async: upload → poll → download results).
 * Used as fallback when PaddleOCR fails.
 */
export async function parsePdfWithMineru(
  pdfPath: string,
  token: string,
  modelVersion: string,
  apiUrl: string = "https://mineru.net/api/v4",
): Promise<ContentRegion[]> {
  // 1. Request upload URL
  const { batch_id, file_urls } = await requestUploadUrl(apiUrl, token, pdfPath, modelVersion);
  const uploadUrl = file_urls[0];
  if (uploadUrl === undefined) {
    throw new Error("[MinerU] No upload URL returned");
  }

  // 2. Upload PDF binary
  await uploadFile(uploadUrl, pdfPath);
  console.log(`[MinerU] Uploaded ${pdfPath}, batch_id=${batch_id}`);

  // 3. Poll for completion
  const result = await pollUntilDone(apiUrl, token, batch_id);
  if (result.full_zip_url === undefined) {
    throw new Error("[MinerU] No zip URL in completed result");
  }

  // 4. Download ZIP and extract content_list.json + images
  const { contentList, imageMap } = await downloadAndExtractContent(result.full_zip_url, pdfPath);
  console.log(`[MinerU] Got ${contentList.length} content entries, ${imageMap.size} images`);

  // 5. Convert to ContentRegion[]
  return convertToRegions(contentList, imageMap);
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
    throw new Error(`[MinerU] Upload URL request failed: ${response.status} ${await response.text()}`);
  }

  const data = batchUploadResponseSchema.parse(await response.json());
  if (data.code !== 0) {
    throw new Error(`[MinerU] API error: ${data.msg}`);
  }

  return data.data;
}

async function uploadFile(uploadUrl: string, pdfPath: string): Promise<void> {
  const fileBytes = await readFile(pdfPath);

  const response = await http.fetch(uploadUrl, {
    method: "PUT",
    body: fileBytes,
    timeout: 60_000,
  });

  if (!response.ok) {
    throw new Error(`[MinerU] File upload failed: ${response.status}`);
  }
}

async function pollUntilDone(
  apiUrl: string,
  token: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<ExtractResult> {
  for (let i = 0; i < MAX_POLL_ATTEMPTS; i++) {
    if (signal?.aborted) {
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

// --- ZIP Extraction ---

interface ZipExtractResult {
  contentList: ContentListEntry[];
  imageMap: Map<string, string>; // ZIP img_path → local file path
}

async function downloadAndExtractContent(zipUrl: string, pdfPath: string): Promise<ZipExtractResult> {
  const zipBuffer = await withRetry(
    async () => {
      const response = await http.fetch(zipUrl, {
        timeout: 60_000,
      });
      if (!response.ok) {
        throw new Error(`[MinerU] ZIP download failed: ${response.status}`);
      }
      return new Uint8Array(await response.arrayBuffer());
    },
    {
      label: "MinerU ZIP download",
      attempts: 2,
      baseDelayMs: 2000,
      shouldRetry: (err) => !(err instanceof Error && err.name === "AbortError"),
    },
  );

  const files = unzipSync(zipBuffer);

  // Extract images from ZIP → data/media/{pdfBasename}/
  const pdfBase = basename(pdfPath, ".pdf");
  const mediaDir = join(process.cwd(), "data", "media", pdfBase);
  const imageMap = new Map<string, string>();

  if (!existsSync(mediaDir)) mkdirSync(mediaDir, { recursive: true });

  for (const [name, data] of Object.entries(files)) {
    if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(name) && data != null && data.length > 0) {
      const safeName = basename(name);
      const localPath = join(mediaDir, safeName);
      await writeFile(localPath, data);
      // Map the ZIP-internal path to the local path
      imageMap.set(name, localPath);
      // Also map just the filename for fuzzy matching
      imageMap.set(safeName, localPath);
    }
  }

  // Find content_list.json
  const contentListKey = Object.keys(files).find((name) => name.endsWith("_content_list.json"));
  if (contentListKey === undefined) {
    const mdKey = Object.keys(files).find((name) => name.endsWith(".md"));
    if (mdKey !== undefined) {
      const mdBytes = files[mdKey];
      if (mdBytes !== undefined) {
        const mdText = new TextDecoder().decode(mdBytes);
        return { contentList: markdownToContentList(mdText), imageMap };
      }
    }
    throw new Error("[MinerU] No content_list.json or .md found in ZIP");
  }

  const contentBytes = files[contentListKey];
  if (contentBytes === undefined) {
    throw new Error("[MinerU] content_list.json is empty");
  }

  return {
    contentList: contentListSchema.parse(JSON.parse(new TextDecoder().decode(contentBytes))),
    imageMap,
  };
}

/** Fallback: convert markdown to content list entries */
function markdownToContentList(md: string): ContentListEntry[] {
  const entries: ContentListEntry[] = [];
  const lines = md.split("\n");
  let currentBlock = "";

  for (const line of lines) {
    if (line.startsWith("#")) {
      if (currentBlock.trim().length > 0) {
        entries.push({ type: "text", text: currentBlock.trim(), page_idx: 0 });
        currentBlock = "";
      }
      entries.push({ type: "text", text: line, page_idx: 0 });
    } else if (line.startsWith("|") || line.startsWith("+-")) {
      if (currentBlock.trim().length > 0) {
        entries.push({ type: "text", text: currentBlock.trim(), page_idx: 0 });
        currentBlock = "";
      }
      entries.push({ type: "table", text: line, page_idx: 0 });
    } else {
      currentBlock += line + "\n";
    }
  }

  if (currentBlock.trim().length > 0) {
    entries.push({ type: "text", text: currentBlock.trim(), page_idx: 0 });
  }

  return entries;
}

// --- ContentRegion Conversion ---

function convertToRegions(entries: ContentListEntry[], imageMap: Map<string, string>): ContentRegion[] {
  const regions: ContentRegion[] = [];
  let pendingCaption: string | null = null;

  for (const entry of entries) {
    const objType = entryTypeToObjectType(entry.type);
    if (objType === null) continue;

    const content = extractContent(entry);
    if (content.length === 0 && objType !== "image") continue;

    // Handle captions
    if (entry.type === "figure_caption" || entry.type === "table_caption") {
      const prev = regions[regions.length - 1];
      if (prev !== undefined && isVisualType(prev.type)) {
        prev.caption = content;
      } else {
        pendingCaption = content;
      }
      continue;
    }

    let caption: string | null = null;
    if (pendingCaption !== null && isVisualType(objType)) {
      caption = pendingCaption;
      pendingCaption = null;
    }

    // Resolve image path from ZIP extraction
    let imagePath: string | null = null;
    if (entry.img_path != null) {
      imagePath = imageMap.get(entry.img_path) ?? imageMap.get(basename(entry.img_path)) ?? null;
    }

    regions.push({
      type: objType,
      pageNum: entry.page_idx,
      content,
      caption,
      imagePath,
    });
  }

  if (pendingCaption !== null) {
    regions.push({
      type: "text",
      pageNum: 0,
      content: pendingCaption,
      caption: null,
      imagePath: null,
    });
  }

  return regions;
}

function extractContent(entry: ContentListEntry): string {
  if (entry.list_items !== undefined) {
    return entry.list_items.join("\n");
  }
  return entry.text?.trim() ?? "";
}

function entryTypeToObjectType(type: string): ObjectType | null {
  switch (type) {
    case "text":
    case "title":
    case "code":
    case "list":
    case "equation":
    case "header":
    case "page_footnote":
      return "text";
    case "table":
      return "table";
    case "image":
    case "figure":
      return "image";
    case "figure_caption":
    case "table_caption":
      return null; // handled as caption attachment
    default:
      return "text";
  }
}

function isVisualType(type: ObjectType): boolean {
  return type === "image" || type === "chart" || type === "table";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
