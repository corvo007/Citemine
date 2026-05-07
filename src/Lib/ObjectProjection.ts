import type { ContentRegion, ProjectedObject } from "@/Types/Retrieval";
import { isNonEvidenceSection, isReferenceContent } from "@/Lib/ChunkFilter";
import { htmlToText, parseHtmlTable } from "@/Lib/HtmlParser";

const MAX_REGION_CHARS = 3000;
const MIN_REGION_CHARS = 20;

/** Split oversized text regions at paragraph boundaries, fallback to line boundaries. */
function splitOversizedRegions(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  for (const r of regions) {
    if (r.type !== "text" || r.content.length <= MAX_REGION_CHARS) {
      result.push(r);
      continue;
    }
    const chunks = splitAtBoundaries(r.content, MAX_REGION_CHARS);
    for (const chunk of chunks) {
      result.push({ ...r, content: chunk });
    }
  }
  return result;
}

const SENTENCE_END_RE = /(?<=[.!?\u3002\uff01\uff1f])\s+/;

/**
 * Greedy split: \n\n (paragraph) → \n (line) → sentence boundary.
 * Each level is a fallback when the previous can't break the text below max.
 */
function splitAtBoundaries(text: string, max: number): string[] {
  return greedySplit(text, /\n\n+/, max, (oversized) =>
    greedySplit(oversized, /\n/, max, (oversizedLine) => greedySplit(oversizedLine, SENTENCE_END_RE, max)),
  );
}

/** Generic greedy accumulate-and-flush. Returns remainder in last element. */
function greedySplit(text: string, sep: RegExp, max: number, onOversized?: (chunk: string) => string[]): string[] {
  const parts = text.split(sep);
  const result: string[] = [];
  let buf = "";
  const joiner = sep.source === "\\n\\n+" ? "\n\n" : sep.source === "\\n" ? "\n" : " ";
  for (const part of parts) {
    if (buf.length > 0 && buf.length + part.length + joiner.length > max) {
      result.push(buf.trim());
      buf = "";
    }
    if (buf.length === 0 && part.length > max && onOversized != null) {
      result.push(...onOversized(part));
      continue;
    }
    buf += (buf.length > 0 ? joiner : "") + part;
  }
  if (buf.trim().length > 0) result.push(buf.trim());
  return result;
}

/** Filter regions that are too short to be useful (panel labels, page numbers, etc.) */
function filterNoise(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter((r) => {
    if (r.type !== "text") return true;
    return r.content.replace(/\s/g, "").length >= MIN_REGION_CHARS;
  });
}

/** Convert content regions (OCR or HTML/API extracted) into ProjectedObjects with RetrievalViews */
export function projectRegions(regions: ContentRegion[], title?: string): ProjectedObject[] {
  const processed = filterNoise(splitOversizedRegions(regions));
  return processed.map((r, i) => projectSingleRegion({ ...r, pageNum: i + 1 }, title, r.pageNum));
}

function projectSingleRegion(region: ContentRegion, title?: string, originalPageNum?: number): ProjectedObject {
  const views = generateViews(region, title);
  return {
    objectType: region.type,
    pageNum: region.pageNum,
    sourcePage: originalPageNum ?? null,
    caption: region.caption,
    semanticSummary: null,
    rawPayload: JSON.stringify({
      content: region.content,
      imagePath: region.imagePath,
    }),
    views,
  };
}

function generateViews(region: ContentRegion, title?: string): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // Text content → lexical_text (for FTS5 + embedding)
  if (region.content.length > 0) {
    // For tables: strip HTML tags so FTS5 doesn't index <td>/<tr> as terms
    const ftsContent = region.type === "table" ? stripHtmlTags(region.content) : region.content;
    // Skip heading-only chunks for text regions — these pollute retrieval with
    // section titles like "3.4. Methods" or "Polymeric nanoparticles". The heading
    // is already included as a contextual prefix on the next substantive chunk.
    if (
      ftsContent.length > 0 &&
      !(
        region.type === "text" &&
        (isNonEvidenceSection(ftsContent) ||
          isReferenceContent(ftsContent) ||
          (region.caption != null &&
            isNonEvidenceSection(region.caption) &&
            (ftsContent.length < 200 || isReferenceContent(ftsContent, 0.3))))
      )
    ) {
      // Contextual Chunk Header: prepend paper title + section heading for embedding context.
      // Skip caption in prefix when it equals ftsContent to avoid duplication (e.g., image regions where content == caption).
      const captionForPrefix = region.caption !== null && region.caption !== ftsContent ? region.caption : null;
      const prefix = buildContextPrefix(title, captionForPrefix);
      views.push({ viewType: "lexical_text", content: prefix + ftsContent, metadata: null });
    }
  }

  // Caption as separate view — only for non-text regions (table/chart/image/diagram).
  // For text regions, the caption (section heading) is already prepended to lexical_text
  // via buildContextPrefix, so a separate caption_text view would be redundant and pollute
  // retrieval results with short heading-only chunks.
  if (
    region.type !== "text" &&
    region.caption !== null &&
    region.caption.length > 0 &&
    region.caption !== region.content
  ) {
    views.push({ viewType: "caption_text", content: region.caption, metadata: null });
  }

  // Table-specific views
  if (region.type === "table") {
    views.push(...generateTableViews(region));
  }

  // Chart/diagram/image: ensure at least 1 view exists for discoverability
  if (region.type === "chart" || region.type === "diagram" || region.type === "image") {
    if (region.caption !== null && region.caption.length > 0) {
      const kw = extractKeywords(region.caption);
      if (kw.length > 0) {
        views.push({ viewType: "keywords", content: kw, metadata: null });
      }
    }
    // No caption → skip text views. A "[Figure on page X]" placeholder
    // has no semantic content and wastes embedding storage without being discoverable.
    // The image can still be found via visual_embedding (below) if imagePath exists.

    // Visual embedding view — will be embedded with image+text multimodal API
    if (region.imagePath !== null && region.imagePath.length > 0) {
      views.push({
        viewType: "visual_embedding",
        content: region.caption ?? "",
        metadata: JSON.stringify({ imagePath: region.imagePath }),
      });
    }
  }

  return views;
}

/** Build contextual prefix from paper title and section heading. Empty string if neither available. */
function buildContextPrefix(title: string | undefined, caption: string | null): string {
  const parts: string[] = [];
  if (title != null && title.length > 0) parts.push(title);
  if (caption != null && caption.length > 0) parts.push(caption);
  if (parts.length === 0) return "";
  return parts.join(" > ") + ": ";
}

function generateTableViews(region: ContentRegion): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // Structure summary (plain text, stripped of HTML)
  const prefix = region.caption !== null ? `${region.caption}: ` : "Table: ";
  const summaryContent = stripHtmlTags(region.content).slice(0, 200);
  const fullSummary = `${prefix}${summaryContent}`.trim();
  if (fullSummary.length > 0 && fullSummary !== "Table:") {
    views.push({ viewType: "structure_summary", content: fullSummary, metadata: null });
  }

  // table_row: per-row expansion with header context
  const rows = parseTableRows(region.content);
  for (const row of rows) {
    const trimmed = row.trim();
    // Skip rows that are empty or only contain separators (e.g. "header | ")
    if (trimmed.length > 0 && trimmed.replace(/[|\s]/g, "").length > 0) {
      views.push({ viewType: "table_row", content: trimmed, metadata: null });
    }
  }

  return views;
}

/** Parse table content into rows (header prepended to each data row). Handles both HTML and Markdown. */
function parseTableRows(content: string): string[] {
  if (content.includes("<table") || content.includes("<tr")) {
    return parseHtmlTable(content);
  }
  return parseMarkdownTableRows(content);
}

/** Parse Markdown pipe-table into "header | row" strings */
function parseMarkdownTableRows(content: string): string[] {
  const lines = content.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length <= 1) return [];

  const dataLines = lines.filter((l) => !/^\|[\s-|]+\|$/.test(l.trim()));
  if (dataLines.length <= 1) return [];

  const header = dataLines[0] ?? "";
  return dataLines.slice(1).map((row) => `${header} | ${row}`);
}

/** Strip HTML tags, decode all entities, collapse whitespace. Backed by linkedom. */
function stripHtmlTags(html: string): string {
  return htmlToText(html);
}

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "is",
  "are",
  "was",
  "were",
  "and",
  "or",
  "but",
  "not",
]);

function extractKeywords(text: string): string {
  return text
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w.toLowerCase()))
    .join(" ");
}
