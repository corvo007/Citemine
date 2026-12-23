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
  ApiExtractionInput,
  FullTextProviderConfig,
} from "./Types";

export { convertToContentRegions } from "./Types";

export { getStrategiesForDomain, getStrategiesForUrl, getStrategiesByDoiPrefix } from "./PublisherStrategies";

export { extractFromApi } from "./ApiExtractor";

export { tryExtractFullText, canExtractFullText } from "./FullTextExtractor";
