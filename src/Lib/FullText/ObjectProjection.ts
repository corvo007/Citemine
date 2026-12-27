import type { ContentRegion, ProjectedObject } from "@/Types/Retrieval";
import { isExtractionPlaceholder } from "@/Lib/Evidence/ChunkFilter";
import {
  INGEST_SKIP_THRESHOLD,
  isSurelyNonEvidence,
  nonEvidenceScore,
  type ChunkPlacement,
} from "@/Lib/Evidence/EvidenceClassifier";
import { htmlTableToMarkdown } from "@/Lib/Html/HtmlTable";
import { buildContextPrefix } from "@/Lib/Evidence/ContextPrefix";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { cleanEvidenceRegion } from "@/Lib/Evidence/TextCleaning";

const MAX_REGION_CHARS = 3000;

interface PageSpan {
  start: number;
  end: number;
  sourcePage: number | null;
}

interface TrackedRegion {
  region: ContentRegion;
  /** Character ranges in `region.content` mapped to each original paragraph's `sourcePage` when packed. */
  pageSpans?: PageSpan[];
}

interface OffsetChunk {
  content: string;
  startOffset: number;
}

function effectiveSourcePage(region: ContentRegion): number | null {
  return region.sourcePage === undefined ? region.pageNum : region.sourcePage;
}

function sourcePageAtOffset(spans: readonly PageSpan[], offset: number): number | null {
  for (const span of spans) {
    if (offset < span.end) return span.sourcePage;
  }
  return spans.at(-1)?.sourcePage ?? null;
}

/** Split oversized text regions at paragraph boundaries; split oversized tables at row boundaries. */
function splitOversizedRegions(regions: TrackedRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  for (const { region: r, pageSpans } of regions) {
    if (r.type === "text") {
      if (r.content.length <= MAX_REGION_CHARS) {
        result.push(r);
      } else {
        for (const chunk of splitAtBoundariesWithOffsets(r.content, MAX_REGION_CHARS)) {
          const sourcePage = pageSpans != null ? sourcePageAtOffset(pageSpans, chunk.startOffset) : r.sourcePage;
          result.push({ ...r, content: chunk.content, sourcePage });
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
  const separatorIndex = lines.findIndex((line) => /^\|[\s\-:|]+\|$/.test(line.trim()));
  if (separatorIndex < 0) {
    // A raw-text fallback has no reliable header. Preserve its text without
    // repeating a guessed first row or treating the whole table as a header.
    return splitAtBoundaries(md, MAX_REGION_CHARS).map((content, i) => ({
      ...region,
      content,
      caption: i === 0 ? region.caption : continuedCaption(region.caption),
    }));
  }
  const dataStart = separatorIndex + 1;
  const headerLines = lines.slice(0, dataStart);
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

function continuedCaption(caption: string | null): string | null {
  if (caption == null || caption.length === 0) return null;
  return /\(continued\)\s*$/i.test(caption) ? caption : `${caption} (continued)`;
}

const SENTENCE_END_RE = /(?<=[.!?\u3002\uff01\uff1f])\s+/;

function splitWithOffsets(text: string, sep: RegExp): Array<{ text: string; offset: number }> {
  const globalSep = new RegExp(sep.source, sep.flags.includes("g") ? sep.flags : `${sep.flags}g`);
  const parts: Array<{ text: string; offset: number }> = [];
  let lastIndex = 0;
  for (const match of text.matchAll(globalSep)) {
    parts.push({ text: text.slice(lastIndex, match.index), offset: lastIndex });
    lastIndex = match.index + match[0].length;
  }
  parts.push({ text: text.slice(lastIndex), offset: lastIndex });
  return parts;
}

/**
 * Greedy split: \n\n (paragraph) → \n (line) → sentence boundary.
 * Each level is a fallback when the previous can't break the text below max.
 */
function splitAtBoundaries(text: string, max: number): string[] {
  return splitAtBoundariesWithOffsets(text, max).map((chunk) => chunk.content);
}

function splitAtBoundariesWithOffsets(text: string, max: number): OffsetChunk[] {
  return greedySplitWithOffsets(text, /\n\n+/, max, 0, (oversized, offset) =>
    greedySplitWithOffsets(oversized, /\n/, max, offset, (oversizedLine, lineOffset) =>
      greedySplitWithOffsets(oversizedLine, SENTENCE_END_RE, max, lineOffset),
    ),
  );
}

/** Generic greedy accumulate-and-flush preserving each chunk's starting character offset. */
function greedySplitWithOffsets(
  text: string,
  sep: RegExp,
  max: number,
  baseOffset: number,
  onOversized?: (chunk: string, offset: number) => OffsetChunk[],
): OffsetChunk[] {
  const parts = splitWithOffsets(text, sep);
  const result: OffsetChunk[] = [];
  let buf = "";
  let bufStart = baseOffset;
  const joiner = sep.source === "\\n\\n+" ? "\n\n" : sep.source === "\\n" ? "\n" : " ";
  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed.length > 0) {
      const leadingWs = buf.length - buf.trimStart().length;
      result.push({ content: trimmed, startOffset: bufStart + leadingWs });
    }
    buf = "";
  };
  for (const part of parts) {
    if (buf.length > 0 && buf.length + part.text.length + joiner.length > max) {
      flush();
    }
    if (buf.length === 0 && part.text.length > max && onOversized != null) {
      result.push(...onOversized(part.text, baseOffset + part.offset));
      continue;
    }
    if (buf.length === 0) {
      if (part.text.length === 0) continue;
      bufStart = baseOffset + part.offset;
      buf = part.text;
    } else {
      buf += joiner + part.text;
    }
  }
  flush();
  return result;
}

/** Discard layout artifacts by their upstream identity, not by the length of scientific text. */
function filterNoise(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter((r) => {
    if (/^(?:Header|Footer|Page[-_ ]?(?:header|footer|number)|Number)$/i.test(r.layoutLabel)) return false;
    if (r.type !== "text") return true;
    return r.content.trim().length > 0;
  });
}

/** PDF layout labels that open a section for the body text after them. */
const SECTION_START_LABELS = new Set(["Title", "Section-header", "Abstract"]);

/**
 * Body paragraphs of one section form one evidence unit before size splitting, as markdownToRegions already
 * does per heading: a sentence cut by a missed layout merge rides with its section instead of standing alone
 * as a fragment (11-10: a fifth of PDF body chunks were such fragments, against 2% from HTML). A heading,
 * table, figure, caption or footnote ends the run; PDF body text takes the
 * heading it follows as its section. Text before the first heading or abstract (title block, authors,
 * affiliations) is not packed, and a region carrying an extraction issue stays alone so the issue keeps
 * pointing at its own text.
 */
function packSectionText(regions: ContentRegion[]): TrackedRegion[] {
  const packed: TrackedRegion[] = [];
  let heading: string | null = null;
  let structured = false;
  let open: TrackedRegion | null = null;
  for (const region of regions) {
    if (region.type === "text" && SECTION_START_LABELS.has(region.layoutLabel)) {
      structured ||= region.layoutLabel !== "Title";
      heading = region.layoutLabel === "Section-header" ? (region.caption ?? region.content).trim() : null;
    }
    const section = region.caption ?? heading;
    const packable =
      region.type === "text" &&
      region.layoutLabel === "Text" &&
      region.extractionIssue == null &&
      (structured || region.caption != null);
    if (packable && open != null && open.region.caption === section) {
      const sourceLinks: ContentRegion["sourceLinks"] =
        open.region.sourceLinks != null || region.sourceLinks != null
          ? [...(open.region.sourceLinks ?? []), ...(region.sourceLinks ?? [])]
          : undefined;
      const nextStart = open.region.content.length + 2;
      const mergedContent = `${open.region.content}\n\n${region.content}`;
      const pageSpans: PageSpan[] = [
        ...(open.pageSpans ?? [
          { start: 0, end: open.region.content.length, sourcePage: effectiveSourcePage(open.region) },
        ]),
        { start: nextStart, end: mergedContent.length, sourcePage: effectiveSourcePage(region) },
      ];
      const merged: TrackedRegion = {
        region: {
          ...open.region,
          content: mergedContent,
          lines: [...open.region.lines, ...region.lines],
          ...(sourceLinks != null ? { sourceLinks } : {}),
        },
        pageSpans,
      };
      packed[packed.length - 1] = merged;
      open = merged;
      continue;
    }
    open = packable ? { region: { ...region, caption: section } } : null;
    // Other text after a heading (footnote, caption) belongs to that section too, as in the Markdown path.
    const sectioned =
      region.type === "text" &&
      region.caption == null &&
      heading != null &&
      !SECTION_START_LABELS.has(region.layoutLabel)
        ? { ...region, caption: heading }
        : region;
    packed.push(open ?? { region: sectioned });
  }
  return packed;
}

/**
 * A packed text unit holding both evidence and text the classifier is sure is not evidence is cut between them:
 * the declarations after a conclusion would otherwise take the conclusion out of retrieval, and a licence line
 * inside a section would ride into it. The unit's own score sets where it starts; a paragraph opens a new piece
 * only when it is as sure of the other side (above INGEST_SKIP_THRESHOLD, or below 1 minus it), and the
 * uncertain ones stay with the piece they are in. A single reference entry is uncertain where a reference list
 * is not, so a list stays whole. Links go with the paragraph that shows their label.
 */
function separateNonEvidence(regions: TrackedRegion[], fulltextSource: string): TrackedRegion[] {
  return regions.flatMap((tracked, i) => {
    const { region, pageSpans } = tracked;
    if (region.type !== "text" || region.layoutLabel !== "Text" || region.extractionIssue != null) return [tracked];
    const parts = splitWithOffsets(region.content, /\n{2,}/g)
      .map((seg) => {
        const leadingWs = seg.text.length - seg.text.trimStart().length;
        return { text: seg.text.trim(), start: seg.offset + leadingWs };
      })
      .filter((part) => part.text.length > 0);
    if (parts.length < 2) return [tracked];
    const placement: ChunkPlacement = {
      fulltextSource,
      sourcePage: effectiveSourcePage(region),
      chunkIndex: i + 1,
      lastChunkIndex: regions.length,
      section: region.caption,
    };
    let nonEvidence = nonEvidenceScore(region.content, placement) > INGEST_SKIP_THRESHOLD;
    const pieces: Array<Array<{ text: string; start: number }>> = [];
    for (const part of parts) {
      const score = nonEvidenceScore(part.text, placement);
      const flips = nonEvidence ? score < 1 - INGEST_SKIP_THRESHOLD : score > INGEST_SKIP_THRESHOLD;
      if (flips) nonEvidence = !nonEvidence;
      const last = pieces.at(-1);
      if (flips || last == null) pieces.push([part]);
      else last.push(part);
    }
    if (pieces.length === 1) return [tracked];
    const owner = (label: string) => Math.max(0, label.length > 0 ? parts.findIndex((p) => p.text.includes(label)) : 0);
    let first = 0;
    return pieces.map((piece) => {
      const range = [first, first + piece.length] as const;
      first += piece.length;
      const content = piece.map((p) => p.text).join("\n\n");
      const links = region.sourceLinks?.filter((link) => {
        const k = owner(link.label);
        return k >= range[0] && k < range[1];
      });
      let piecePageSpans: PageSpan[] | undefined;
      let pieceSourcePage = region.sourcePage;
      if (pageSpans != null) {
        piecePageSpans = [];
        let cursor = 0;
        for (const p of piece) {
          const end = cursor + p.text.length;
          piecePageSpans.push({ start: cursor, end, sourcePage: sourcePageAtOffset(pageSpans, p.start) });
          cursor = end + 2;
        }
        pieceSourcePage = piecePageSpans[0]?.sourcePage ?? region.sourcePage;
      }
      return {
        region: {
          ...region,
          content,
          sourcePage: pieceSourcePage,
          lines: [],
          ...(links != null ? { sourceLinks: links } : {}),
        },
        ...(piecePageSpans != null ? { pageSpans: piecePageSpans } : {}),
      };
    });
  });
}

/**
 * Convert content regions (OCR or HTML/API extracted) into ProjectedObjects with RetrievalViews.
 * `fulltextSource` is what works.fulltext_source will hold ("pdf_ocr", "html_api"): the evidence classifier reads
 * it, with the chunk's order and page, exactly as retrieval later reads them back.
 */
export function projectRegions(
  regions: ContentRegion[],
  title: string | undefined,
  fulltextSource: string,
): ProjectedObject[] {
  // Every ingestion source passes here. Clean before splitting so signed URLs cannot consume chunk budgets.
  // Page furniture goes before packing, so a running head cannot end a section; splitting may leave empties.
  const cleaned = filterNoise(regions.map(cleanEvidenceRegion));
  const processed = filterNoise(splitOversizedRegions(separateNonEvidence(packSectionText(cleaned), fulltextSource)));
  // The header title is cleaned like the stored work title, so readers can strip it by that title.
  title = title == null ? undefined : plainMetadataText(title);
  return processed.map((r, i) => {
    const sourcePage = r.sourcePage === undefined ? r.pageNum : r.sourcePage;
    const placement: ChunkPlacement = {
      fulltextSource,
      sourcePage,
      chunkIndex: i + 1,
      lastChunkIndex: processed.length,
      section: r.caption,
    };
    return projectSingleRegion({ ...r, pageNum: i + 1 }, title, placement);
  });
}

function projectSingleRegion(
  region: ContentRegion,
  title: string | undefined,
  placement: ChunkPlacement,
): ProjectedObject {
  const views = generateViews(region, title, placement);
  return {
    objectType: region.type,
    pageNum: region.pageNum,
    sourcePage: placement.sourcePage,
    caption: region.caption,
    semanticSummary: null,
    rawPayload: JSON.stringify({
      content: region.content,
      imagePath: region.imagePath,
      ...(region.type === "table" ? { bbox: region.bbox, lines: region.lines } : {}),
      ...(region.sectionHeading != null ? { sectionHeading: region.sectionHeading } : {}),
      ...(region.sectionPath != null && region.sectionPath.length > 0 ? { sectionPath: region.sectionPath } : {}),
      ...(region.sourceLinks != null ? { sourceLinks: region.sourceLinks } : {}),
      ...(region.extractionIssue != null ? { extractionIssue: region.extractionIssue } : {}),
    }),
    views,
  };
}

function generateViews(
  region: ContentRegion,
  title: string | undefined,
  placement: ChunkPlacement,
): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // Text content → lexical_text (for FTS5 + embedding)
  if (region.content.length > 0 && !isExtractionPlaceholder(region.content)) {
    // FTS accepts newlines. Keep normalized table row boundaries for evidence readback.
    const ftsContent = region.content;
    // Text the evidence classifier is sure is not evidence gets no view, so no embedding is spent on it; retrieval
    // judges the rest with its own, looser threshold. The object is stored either way and can be projected again.
    if (!(region.type === "text" && isSurelyNonEvidence(region.content, placement))) {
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
    // Table captions already prefix lexical_text; a separate heading-only view duplicates readback.
    (region.type !== "table" || !views.some((view) => view.viewType === "lexical_text")) &&
    region.caption !== null &&
    region.caption.length > 0 &&
    !isExtractionPlaceholder(region.caption) &&
    region.caption !== region.content
  ) {
    views.push({ viewType: "caption_text", content: region.caption, metadata: null });
  }

  // Chart/diagram/image: ensure at least 1 view exists for discoverability
  if (region.type === "chart" || region.type === "diagram" || region.type === "image") {
    if (region.caption !== null && region.caption.length > 0 && !isExtractionPlaceholder(region.caption)) {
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
        content: region.caption != null && !isExtractionPlaceholder(region.caption) ? region.caption : "",
        metadata: JSON.stringify({ imagePath: region.imagePath }),
      });
    }
  }

  return views;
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
]);

function extractKeywords(text: string): string {
  return text
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w.toLowerCase()))
    .join(" ");
}
