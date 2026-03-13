import type { OcrRegion, ObjectType } from "@/Types/Retrieval";
import { withRetry } from "@/Lib/Retry";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";

const MINERU_API = "https://mineru.net/api/v4";
const POLL_INTERVAL_MS = 3000;
const MAX_POLL_ATTEMPTS = 60; // 3s * 60 = 3 minutes max wait

// --- MinerU API Types ---

interface MineruApiResponse<T> {
  code: number;
  msg: string;
  data: T;
}

interface BatchUploadData {
  batch_id: string;
  file_urls: string[];
}

interface ExtractResult {
  file_name: string;
  state: "done" | "pending" | "running" | "failed" | "converting" | "waiting-file";
  full_zip_url?: string;
  err_msg?: string;
}

interface BatchResultData {
  batch_id: string;
  extract_result: ExtractResult[];
}

interface ContentListEntry {
  type: string;
  text?: string;
  page_idx: number;
  bbox?: number[];
  img_path?: string;
  sub_type?: string;
  list_items?: string[];
}

/**
 * Parse a PDF via MinerU cloud API (async: upload → poll → download results).
 * Used as fallback when PaddleOCR fails.
 */
export async function parsePdfWithMineru(pdfPath: string, token: string, modelVersion: string): Promise<OcrRegion[]> {
  // 1. Request upload URL
  const { batch_id, file_urls } = await requestUploadUrl(token, pdfPath, modelVersion);
  const uploadUrl = file_urls[0];
  if (uploadUrl === undefined) {
    throw new Error("[MinerU] No upload URL returned");
  }

  // 2. Upload PDF binary
  await uploadFile(uploadUrl, pdfPath);
  console.log(`[MinerU] Uploaded ${pdfPath}, batch_id=${batch_id}`);

  // 3. Poll for completion
  const result = await pollUntilDone(token, batch_id);
  if (result.full_zip_url === undefined) {
    throw new Error("[MinerU] No zip URL in completed result");
  }

  // 4. Download ZIP and extract content_list.json
  const contentList = await downloadAndExtractContent(result.full_zip_url);
  console.log(`[MinerU] Got ${contentList.length} content entries`);

  // 5. Convert to OcrRegion[]
  return convertToRegions(contentList);
}

// --- API Calls ---

async function requestUploadUrl(token: string, pdfPath: string, modelVersion: string): Promise<BatchUploadData> {
  const fileName = pdfPath.split("/").pop() ?? "document.pdf";

  const response = await fetch(`${MINERU_API}/file-urls/batch`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      files: [{ name: fileName }],
      model_version: modelVersion,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`[MinerU] Upload URL request failed: ${response.status} ${await response.text()}`);
  }

  const data = (await response.json()) as MineruApiResponse<BatchUploadData>;
  if (data.code !== 0) {
    throw new Error(`[MinerU] API error: ${data.msg}`);
  }

  return data.data;
}

async function uploadFile(uploadUrl: string, pdfPath: string): Promise<void> {
  const fileBytes = await readFile(pdfPath);

  const response = await fetch(uploadUrl, {
    method: "PUT",
    body: fileBytes,
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    throw new Error(`[MinerU] File upload failed: ${response.status}`);
  }
}

async function pollUntilDone(token: string, batchId: string): Promise<ExtractResult> {
  for (let i = 0; i < MAX_POLL_ATTEMPTS; i++) {
    const response = await fetch(`${MINERU_API}/extract-results/batch/${batchId}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      throw new Error(`[MinerU] Poll failed: ${response.status}`);
    }

    const data = (await response.json()) as MineruApiResponse<BatchResultData>;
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

async function downloadAndExtractContent(zipUrl: string): Promise<ContentListEntry[]> {
  const zipBuffer = await withRetry(
    async () => {
      const response = await fetch(zipUrl, {
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        throw new Error(`[MinerU] ZIP download failed: ${response.status}`);
      }
      return new Uint8Array(await response.arrayBuffer());
    },
    { label: "MinerU ZIP download", attempts: 2, baseDelayMs: 2000 },
  );

  const files = unzipSync(zipBuffer);

  // Find content_list.json (filename pattern: *_content_list.json)
  const contentListKey = Object.keys(files).find((name) => name.endsWith("_content_list.json"));
  if (contentListKey === undefined) {
    // Fallback: try parsing full.md instead
    const mdKey = Object.keys(files).find((name) => name.endsWith(".md"));
    if (mdKey !== undefined) {
      const mdBytes = files[mdKey];
      if (mdBytes !== undefined) {
        const mdText = new TextDecoder().decode(mdBytes);
        return markdownToContentList(mdText);
      }
    }
    throw new Error("[MinerU] No content_list.json or .md found in ZIP");
  }

  const contentBytes = files[contentListKey];
  if (contentBytes === undefined) {
    throw new Error("[MinerU] content_list.json is empty");
  }

  return JSON.parse(new TextDecoder().decode(contentBytes)) as ContentListEntry[];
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

// --- OcrRegion Conversion ---

function convertToRegions(entries: ContentListEntry[]): OcrRegion[] {
  const regions: OcrRegion[] = [];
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

    regions.push({
      type: objType,
      pageNum: entry.page_idx,
      content,
      caption,
      imagePath: null,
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
