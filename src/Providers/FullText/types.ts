/**
 * FullText extraction types - supports HTML scraping and API-based full-text retrieval
 */

import type { ContentRegion } from "@/Types/Retrieval";

/** Strategy type for full-text extraction */
export type StrategyType = "html" | "api" | "pdf";

/** Base strategy interface */
export interface FullTextStrategy {
  type: StrategyType;
  priority: number;
}

/** HTML scraping strategy */
export interface HtmlStrategy extends FullTextStrategy {
  type: "html";
  domainPattern: RegExp;
  selectors: PublisherSelectors;
  /** Optional custom extraction function name */
  customExtractor?: string;
}

/** API-based strategy */
export interface ApiStrategy extends FullTextStrategy {
  type: "api";
  provider: "elsevier" | "springer" | "wiley";
  endpoint: string;
  /** Environment variable name for API key */
  apiKeyEnv: string;
  /** Whether institutional token is required */
  requiresInsttoken?: boolean;
}

/** DOM selectors for HTML extraction */
export interface PublisherSelectors {
  title: string[];
  abstract: string[];
  body: string[];
  figures: string[];
  references: string[];
}

/** Extracted full-text content */
export interface ExtractedFullText {
  /** Article title */
  title: string;
  /** Abstract text */
  abstract: string;
  /** Body sections with headings */
  sections: Array<{
    heading: string;
    text: string;
  }>;
  /** Figures with captions and image URLs */
  figures: Array<{
    id: string;
    caption: string;
    imgUrl: string;
    downloaded?: boolean;
    localPath?: string;
  }>;
  /** Reference list */
  references: string[];
  /** Extraction source */
  source: "html" | "api";
  /** Source URL (landing page or API endpoint) */
  sourceUrl: string;
}

/** Result of full-text extraction attempt */
export type FullTextResult = { success: true; content: ExtractedFullText } | { success: false; error: string };

/** Configuration for full-text extraction */
export interface FullTextConfig {
  /** Enable full-text extraction */
  enabled: boolean;
  /** Timeout for extraction in ms */
  timeoutMs: number;
  /** Maximum figures to download */
  maxFigures: number;
  /** Fallback to PDF if full-text extraction fails */
  fallbackToPdf: boolean;
  /** Priority order of sources */
  preferredSources: Array<"api" | "html" | "pdf">;
}

/** Input for extraction from HTML */
export interface HtmlExtractionInput {
  url: string;
  selectors: PublisherSelectors;
  timeoutMs: number;
  maxFigures: number;
}

/** Input for extraction from API */
export interface ApiExtractionInput {
  doi: string;
  strategy: ApiStrategy;
  timeoutMs: number;
  maxFigures: number;
}

/** Convert ExtractedFullText to ContentRegion[] for ingestion pipeline */
export function convertToContentRegions(extracted: ExtractedFullText): ContentRegion[] {
  const regions: ContentRegion[] = [];
  let pageNum = 1;

  // Abstract as first region
  if (extracted.abstract.length > 0) {
    regions.push({
      type: "text",
      pageNum: pageNum++,
      content: extracted.abstract,
      caption: "Abstract",
      imagePath: null,
    });
  }

  // Body sections
  for (const section of extracted.sections) {
    regions.push({
      type: "text",
      pageNum: pageNum++,
      content: section.text,
      caption: section.heading,
      imagePath: null,
    });
  }

  // Figures
  for (const figure of extracted.figures) {
    regions.push({
      type: inferFigureType(figure.caption),
      pageNum: pageNum++,
      content: figure.caption,
      caption: figure.caption,
      imagePath: figure.localPath || null,
    });
  }

  return regions;
}

/** Infer figure type from caption */
function inferFigureType(caption: string): ContentRegion["type"] {
  const lower = caption.toLowerCase();
  if (lower.includes("table")) return "table";
  if (lower.includes("chart") || lower.includes("graph")) return "chart";
  if (lower.includes("diagram")) return "diagram";
  if (lower.includes("fig") || lower.includes("figure")) return "image";
  return "image";
}
