import type { ContentRegion, ProjectedObject } from "@/Types/Retrieval";
import { isLikelyHeading, isNonEvidenceSection } from "@/Lib/ChunkFilter";

/** Convert content regions (OCR or HTML/API extracted) into ProjectedObjects with RetrievalViews */
export function projectRegions(regions: ContentRegion[], title?: string): ProjectedObject[] {
  return regions.map((r) => projectSingleRegion(r, title));
}

function projectSingleRegion(region: ContentRegion, title?: string): ProjectedObject {
  const views = generateViews(region, title);
  return {
    objectType: region.type,
    pageNum: region.pageNum,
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
      !(region.type === "text" && (isLikelyHeading(ftsContent) || isNonEvidenceSection(ftsContent)))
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
    } else if (views.length === 0) {
      // No content, no caption — emit placeholder so the region gets embedded and is discoverable
      views.push({ viewType: "caption_text", content: `[Figure on page ${region.pageNum + 1}]`, metadata: null });
    }

    // Visual embedding view — will be embedded with image+text multimodal API
    if (region.imagePath !== null && region.imagePath.length > 0) {
      views.push({
        viewType: "visual_embedding",
        content: region.caption ?? `[Figure on page ${region.pageNum + 1}]`,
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
    return parseHtmlTableRows(content);
  }
  return parseMarkdownTableRows(content);
}

// Pre-compiled regexes for HTML table parsing (avoid re-creation per call)
const TR_RE = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
const CELL_RE = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;

/** Parse HTML <table> into "header | row" strings */
function parseHtmlTableRows(html: string): string[] {
  TR_RE.lastIndex = 0;
  const rows: string[][] = [];
  let match;
  while ((match = TR_RE.exec(html)) !== null) {
    CELL_RE.lastIndex = 0;
    const cells: string[] = [];
    let cellMatch;
    while ((cellMatch = CELL_RE.exec(match[1]!)) !== null) {
      cells.push(stripHtmlTags(cellMatch[1]!).trim());
    }
    if (cells.length > 0) rows.push(cells);
  }

  if (rows.length <= 1) return [];

  const header = rows[0]!.join(" | ");
  return rows.slice(1).map((row) => `${header} | ${row.join(" | ")}`);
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

/** Strip HTML tags, decode common entities, collapse whitespace */
function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#?\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
