/**
 * Full-text extraction provider
 * Supports HTML scraping and API-based retrieval for major publishers
 */

export type {
  BaseStrategy,
  HtmlStrategy,
  ApiStrategy,
  PublisherSelectors,
  ExtractedFullText,
  FullTextResult,
  HtmlExtractionInput,
  ApiExtractionInput,
  FullTextProviderConfig,
} from "./types";

export { convertToContentRegions } from "./types";

export {
  getStrategiesForDomain,
  getStrategiesForUrl,
  isSupportedDomain,
  getSupportedDomains,
} from "./PublisherStrategies";

export { extractFromHtml } from "./HtmlExtractor";
export { extractFromApi } from "./ApiExtractor";

export { tryExtractFullText, canExtractFullText } from "./FullTextExtractor";
