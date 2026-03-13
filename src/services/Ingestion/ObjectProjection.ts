import type { OcrRegion, ProjectedObject } from "@/Types/Retrieval";

/** Convert OCR regions into ProjectedObjects with RetrievalViews */
export function projectRegions(regions: OcrRegion[]): ProjectedObject[] {
  return regions.map(projectSingleRegion);
}

function projectSingleRegion(region: OcrRegion): ProjectedObject {
  const views = generateViews(region);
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

function generateViews(region: OcrRegion): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // All types get lexical_text (for FTS5)
  if (region.content.length > 0) {
    views.push({
      viewType: "lexical_text",
      content: region.content,
      metadata: null,
    });
  }

  // Caption (if present)
  if (region.caption !== null && region.caption.length > 0) {
    views.push({
      viewType: "caption_text",
      content: region.caption,
      metadata: null,
    });
  }

  // Table-specific views
  if (region.type === "table") {
    views.push(...generateTableViews(region));
  }

  // Chart/diagram/image: keywords from caption
  if ((region.type === "chart" || region.type === "diagram" || region.type === "image") && region.caption !== null) {
    views.push({
      viewType: "keywords",
      content: extractKeywords(region.caption),
      metadata: null,
    });
  }

  return views;
}

function generateTableViews(region: OcrRegion): ProjectedObject["views"] {
  const views: ProjectedObject["views"] = [];

  // Structure summary
  const prefix = region.caption !== null ? `${region.caption}: ` : "Table: ";
  views.push({
    viewType: "structure_summary",
    content: `${prefix}${region.content.slice(0, 200)}`,
    metadata: null,
  });

  // table_row: per-row expansion with header context
  const rows = parseTableRows(region.content);
  for (const row of rows) {
    views.push({ viewType: "table_row", content: row, metadata: null });
  }

  return views;
}

function parseTableRows(content: string): string[] {
  const lines = content.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length <= 1) return [];

  // Skip separator lines (e.g., |---|---|)
  const dataLines = lines.filter((l) => !/^\|[\s-|]+\|$/.test(l.trim()));
  if (dataLines.length <= 1) return [];

  const header = dataLines[0] ?? "";
  return dataLines.slice(1).map((row) => `${header} | ${row}`);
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
