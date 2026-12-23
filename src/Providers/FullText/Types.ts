/**
 * FullText extraction types — supports HTML scraping and API-based full-text retrieval.
 *
 * API keys are stored in DB (via Settings API fullTextProviders),
 * NOT in environment variables.
 */

import type { ContentRegion } from "@/Types/Retrieval";
import type { FullTextProviderConfig } from "@/Types/ProviderSettings";

// Re-export for convenience
export type { FullTextProviderConfig } from "@/Types/ProviderSettings";

// ── Publisher strategy types (domain → extraction method) ──

/** Strategy type for full-text extraction */
export type StrategyType = "html" | "api";

/** Base strategy interface */
export interface BaseStrategy {
  type: StrategyType;
  priority: number;
}

/** HTML scraping strategy */
export interface HtmlStrategy extends BaseStrategy {
  type: "html";
  domainPattern: RegExp;
  selectors: PublisherSelectors;
}

/** API-based strategy — links domain to a provider type (derived from FullTextProviderConfig) */
export interface ApiStrategy extends BaseStrategy {
  type: "api";
  /** Which fullTextProvider to use — must match a non-scraper FullTextProviderConfig["provider"] */
  providerType: Exclude<FullTextProviderConfig["provider"], "html_scraper">;
  endpoint: string;
}

/** DOM selectors for HTML extraction */
export interface PublisherSelectors {
  title: string[];
  abstract: string[];
  body: string[];
  figures: string[];
  references: string[];
}

// ── Extraction results ──

/** Extracted full-text content */
export interface ExtractedFullText {
  title: string;
  abstract: string;
  /**
   * `path`: the titles from the top-level section down to this one (its own heading last), when the source
   * nests sections; absent for sources that give only flat headings.
   */
  sections: Array<{ heading: string; text: string; path?: string[] }>;
  figures: Array<{
    id: string;
    caption: string;
    imgUrl: string;
    downloaded?: boolean;
    localPath?: string;
  }>;
  references: string[];
  source: "html" | "api";
  sourceUrl: string;
  /** Raw Markdown (from Defuddle or reconstructed). When present, ingestion uses markdownToRegions for table-aware region detection. */
  markdown?: string;
}

/** Result of full-text extraction attempt */
export type FullTextResult = { success: true; content: ExtractedFullText } | { success: false; error: string };

// ── Extraction inputs ──

/** Input for extraction from API */
export interface ApiExtractionInput {
  doi: string;
  providerConfig: FullTextProviderConfig;
  endpoint: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

// ── Conversion ──

import { ZERO_BBOX } from "@/Types/Retrieval";

/** Convert ExtractedFullText to ContentRegion[] for ingestion pipeline */
export function convertToContentRegions(extracted: ExtractedFullText): ContentRegion[] {
  const regions: ContentRegion[] = [];
  let pageNum = 1;

  if (extracted.abstract.length > 0) {
    regions.push({
      type: "text",
      pageNum: pageNum++,
      sourcePage: null,
      content: extracted.abstract,
      caption: "Abstract",
      imagePath: null,
      bbox: ZERO_BBOX,
      layoutLabel: "Text",
      lines: [],
    });
  }

  for (const section of extracted.sections) {
    regions.push({
      type: "text",
      pageNum: pageNum++,
      sourcePage: null,
      content: section.text,
      caption: section.heading,
      ...(section.path != null && section.path.length > 0 ? { sectionPath: section.path } : {}),
      imagePath: null,
      bbox: ZERO_BBOX,
      layoutLabel: "Text",
      lines: [],
    });
  }

  for (const figure of extracted.figures) {
    regions.push({
      type: inferFigureType(figure.caption),
      pageNum: pageNum++,
      sourcePage: null,
      content: figure.caption,
      caption: figure.caption,
      sourceLinks: [{ url: figure.imgUrl, label: figure.caption, kind: "image" }],
      imagePath: figure.localPath ?? null,
      bbox: ZERO_BBOX,
      layoutLabel: "Picture",
      lines: [],
    });
  }

  return regions;
}

function inferFigureType(caption: string): ContentRegion["type"] {
  // A figure can discuss a table, micrograph or stable material without changing its object type.
  if (/^\s*Table\s+[A-Z]?\d+(?:\b|[.:])/i.test(caption)) return "table";
  return "image";
}
