import type { ContentRegion, ProjectedObject } from "@/Types/Retrieval";
import { isNonEvidenceSection, isReferenceContent } from "@/Lib/ChunkFilter";
import { htmlToText } from "@/Lib/HtmlParser";
import { parseHTML } from "linkedom";
import type { SourceSnapshot } from "@/Types/SourceProvenance";
import { createSourceSpanMatcher } from "@/Lib/SourceProvenance";
import { buildContextPrefix } from "@/Lib/ContextPrefix";
import { sourceParentRegions } from "@/Lib/SourceParentProjection";
import { objectProjectionOptionsSchema, type ObjectProjectionOptions, type SourceUnit } from "@/Types/SourceUnit";
import { cleanEvidenceRegion, cleanEvidenceText } from "@/Lib/TextCleaning";

const MAX_REGION_CHARS = 3000;
const MIN_REGION_CHARS = 20;

/** Split oversized text regions at paragraph boundaries; split oversized tables at row boundaries. */
function splitOversizedRegions(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  for (const r of regions) {
    if (r.type === "text") {
      if (r.content.length <= MAX_REGION_CHARS) {
        result.push(r);
      } else {
        for (const chunk of splitAtBoundaries(r.content, MAX_REGION_CHARS)) {
          result.push({ ...r, content: chunk });
        }
      }
    } else if (r.type === "table") {
      // Normalize HTML tables to markdown for better FTS indexing (htmlToText
      // concatenates cells without separators: "Cell1Cell2" vs "| Cell1 | Cell2 |")
      const isHtml = r.content.includes("<table") || r.content.includes("<tr");
      const normalized = isHtml ? { ...r, content: htmlTableToMarkdown(r.content) } : r;
      if (normalized.content.length > MAX_REGION_CHARS) {
        result.push(...splitTableAtRows(normalized));
      } else {
        result.push(normalized);
      }
    } else {
      result.push(r);
    }
  }
  return result;
}

/**
 * Split an oversized table at row boundaries, copying the header into each chunk
 * (academic "continuation table" pattern). Each chunk is self-contained and readable.
 * HTML tables are normalized to markdown pipe format before splitting.
 */
function splitTableAtRows(region: ContentRegion): ContentRegion[] {
  // Caller (splitOversizedRegions) guarantees content is already markdown-normalized
  const md = region.content;

  if (md.length <= MAX_REGION_CHARS) return [region];

  const lines = md.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length <= 2) return [{ ...region, content: md }];

  // Header = all lines before the separator (| --- | --- |), including the separator itself.
  // Supports multi-row headers (e.g., merged column groups in academic tables).
  const headerLines: string[] = [];
  let dataStart = 0;
  for (let i = 0; i < lines.length; i++) {
    headerLines.push(lines[i] ?? "");
    if (/^\|[\s\-:|]+\|$/.test(lines[i]?.trim() ?? "")) {
      dataStart = i + 1;
      break;
    }
  }
  if (dataStart === 0) {
    // No separator found — treat first line as header
    dataStart = 1;
  }

  const header = headerLines.join("\n");
  const maxDataChars = MAX_REGION_CHARS - header.length - 1;
  if (maxDataChars <= 0) return [{ ...region, content: md }];

  const dataLines = lines.slice(dataStart);
  if (dataLines.length === 0) return [{ ...region, content: md }];

  const chunks: ContentRegion[] = [];
  let currentRows: string[] = [];
  let currentSize = 0;

  for (const row of dataLines) {
    if (currentSize + row.length + 1 > maxDataChars && currentRows.length > 0) {
      chunks.push({
        ...region,
        content: header + "\n" + currentRows.join("\n"),
        caption: chunks.length === 0 ? region.caption : continuedCaption(region.caption),
      });
      currentRows = [];
      currentSize = 0;
    }
    currentRows.push(row);
    currentSize += row.length + 1;
  }

  if (currentRows.length > 0) {
    chunks.push({
      ...region,
      content: header + "\n" + currentRows.join("\n"),
      caption: chunks.length === 0 ? region.caption : continuedCaption(region.caption),
    });
  }

  return chunks.length > 0 ? chunks : [{ ...region, content: md }];
}

function continuedCaption(caption: string | null): string {
  if (caption == null || caption.length === 0) return "(continued)";
  return `${caption} (continued)`;
}

/** Convert HTML <table> to markdown pipe format. Falls back to htmlToText for non-table HTML. */
function htmlTableToMarkdown(html: string): string {
  const { document } = parseHTML(html);
  const trs = document.querySelectorAll("tr");
  if (trs.length === 0) return htmlToText(html);

  const getRow = (tr: Element): string => {
    const cells: string[] = [];
    for (const cell of tr.querySelectorAll("td, th")) {
      cells.push((cell.textContent ?? "").trim().replace(/\|/g, "\\|"));
    }
    return "| " + cells.join(" | ") + " |";
  };

  // Detect header rows: <thead> rows, or first row if it contains <th>
  const thead = document.querySelector("thead");
  const headerTrs =
    thead != null
      ? thead.querySelectorAll("tr")
      : (() => {
          const first = trs[0];
          return first?.querySelector("th") != null ? [first] : [];
        })();

  const headerRows: string[] = [];
  const headerSet = new Set(Array.from(headerTrs));
  for (const tr of headerTrs) {
    headerRows.push(getRow(tr));
  }

  const dataRows: string[] = [];
  for (const tr of trs) {
    if (!headerSet.has(tr)) dataRows.push(getRow(tr));
  }

  const allRows = [...headerRows, ...dataRows];
  if (allRows.length === 0) return htmlToText(html);

  // Insert separator after header rows
  if (headerRows.length > 0) {
    const cellCount = (headerRows[0] ?? "").split("|").length - 2;
    const sep = "| " + Array.from({ length: Math.max(cellCount, 1) }, () => "---").join(" | ") + " |";
    allRows.splice(headerRows.length, 0, sep);
  }

  return allRows.join("\n");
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
export function projectRegions(
  regions: ContentRegion[],
  title?: string,
  sourceSnapshot?: SourceSnapshot,
  options: ObjectProjectionOptions = {},
): ProjectedObject[] {
  const { sourceParentMaxViewChars } = objectProjectionOptionsSchema.parse(options);
  // Every ingestion source passes here. Clean before splitting so signed URLs cannot consume chunk budgets.
  const processed = filterNoise(splitOversizedRegions(regions.map(cleanEvidenceRegion)));
  title = title == null ? undefined : cleanEvidenceText(title).text;
  const prepared =
    sourceParentMaxViewChars == null
      ? processed.map((region) => ({ region, sourceUnit: undefined }))
      : sourceParentRegions(processed, sourceSnapshot, title, sourceParentMaxViewChars);
  const matchSource = createSourceSpanMatcher(sourceSnapshot);
  return prepared.map(({ region: r, sourceUnit }, i) => {
    // Source-parent expansion may restore raw source text. Clean it too, without claiming unchanged offsets.
    const cleaned = cleanEvidenceRegion(r);
    const unchanged = cleaned.content === r.content;
    return projectSingleRegion(
      {
        ...cleaned,
        pageNum: i + 1,
        sourceSpan: sourceUnit == null && unchanged ? (matchSource(cleaned.content) ?? undefined) : undefined,
      },
      title,
      sourceUnit == null || !unchanged ? r.pageNum : undefined,
      unchanged ? sourceUnit : undefined,
    );
  });
}

function projectSingleRegion(
  region: ContentRegion,
  title?: string,
  originalPageNum?: number,
  sourceUnit?: SourceUnit,
): ProjectedObject {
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
      ...(region.sourceLinks != null ? { sourceLinks: region.sourceLinks } : {}),
      ...(region.sourceSpan != null ? { sourceSpan: region.sourceSpan } : {}),
      ...(sourceUnit != null ? { sourceUnit } : {}),
    }),
    views,
  };
}

function generateViews(region: ContentRegion, title?: string): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // Text content → lexical_text (for FTS5 + embedding)
  if (region.content.length > 0) {
    // For tables: collapse newlines into single line for FTS5 (content is already
    // markdown-normalized by splitOversizedRegions; stripHtmlTags is a no-op for pipes)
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
