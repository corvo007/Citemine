/**
 * Main full-text extraction orchestrator
 * Dispatches to HTML or API extractors based on publisher strategy
 */

import type { FullTextConfig, FullTextResult, ExtractedFullText, HtmlStrategy, ApiStrategy } from "./types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { getStrategiesForUrl, getStrategiesForDomain } from "./PublisherStrategies";

/**
 * Try to extract full text from a paper using available strategies
 * Returns null if extraction fails or is not supported
 */
export async function tryExtractFullText(
  paper: NormalizedPaper,
  config: FullTextConfig,
): Promise<ExtractedFullText | null> {
  if (!config.enabled) {
    return null;
  }

  // Get strategies for this paper's domain
  const strategies = paper.landingPageUrl
    ? getStrategiesForUrl(paper.landingPageUrl)
    : paper.publisherDomain
      ? getStrategiesForDomain(paper.publisherDomain)
      : [];

  if (strategies.length === 0) {
    return null;
  }

  // Sort by priority
  const sortedStrategies = [...strategies].sort((a, b) => a.priority - b.priority);

  // Try each preferred source type in order
  for (const sourceType of config.preferredSources) {
    const sourceStrategies = sortedStrategies.filter((s) => s.type === sourceType);

    for (const strategy of sourceStrategies) {
      try {
        let result: FullTextResult | null = null;

        if (strategy.type === "api" && paper.doi) {
          result = await tryExtractFromApi(paper.doi, strategy as ApiStrategy, config);
        } else if (strategy.type === "html" && paper.landingPageUrl) {
          result = await tryExtractFromHtml(paper.landingPageUrl, strategy as HtmlStrategy, config);
        }

        if (result?.success && isValidContent(result.content)) {
          console.log(`[FullText] Success via ${strategy.type} for ${paper.title.slice(0, 50)}...`);
          return result.content;
        }
      } catch (err) {
        console.warn(
          `[FullText] ${strategy.type} failed for ${paper.title.slice(0, 50)}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        continue;
      }
    }
  }

  // All strategies failed
  if (config.fallbackToPdf) {
    console.log(`[FullText] All strategies failed, falling back to PDF for ${paper.title.slice(0, 50)}...`);
  }

  return null;
}

/**
 * Try HTML extraction with timeout
 */
async function tryExtractFromHtml(
  url: string,
  strategy: HtmlStrategy,
  config: FullTextConfig,
): Promise<FullTextResult> {
  const { extractFromHtml } = await import("./HtmlExtractor");

  return extractFromHtml({
    url,
    selectors: strategy.selectors,
    timeoutMs: config.timeoutMs,
    maxFigures: config.maxFigures,
  });
}

/**
 * Try API extraction with timeout
 */
async function tryExtractFromApi(doi: string, strategy: ApiStrategy, config: FullTextConfig): Promise<FullTextResult> {
  const { extractFromApi } = await import("./ApiExtractor");

  return extractFromApi({
    doi,
    strategy,
    timeoutMs: config.timeoutMs,
    maxFigures: config.maxFigures,
  });
}

/**
 * Validate extracted content has sufficient text
 */
function isValidContent(content: ExtractedFullText): boolean {
  const totalTextLength = content.abstract.length + content.sections.reduce((sum, s) => sum + s.text.length, 0);

  // Require at least 500 characters of text
  return totalTextLength >= 500;
}

/**
 * Check if a paper can potentially have full-text extraction
 */
export function canExtractFullText(paper: NormalizedPaper): boolean {
  if (paper.landingPageUrl) {
    const strategies = getStrategiesForUrl(paper.landingPageUrl);
    return strategies.length > 0;
  }

  if (paper.publisherDomain) {
    const strategies = getStrategiesForDomain(paper.publisherDomain);
    return strategies.length > 0;
  }

  return false;
}

/**
 * Get estimated extraction time for a publisher
 * Used for performance logging
 */
export function getEstimatedExtractionTime(domain: string): number {
  // Tier 1 (fast): MDPI, PLOS, arXiv - ~5-8s
  // Tier 2 (medium): BMC, Nature, Springer - ~8-12s
  // Tier 3 (slow): ScienceDirect, Wiley with Cloudflare - ~15-30s

  const tier1 = /mdpi\.com|plos\.org|arxiv\.org|ar5iv\.org|ncbi\.nlm\.nih\.gov/;
  const tier2 = /frontiersin\.org|biomedcentral\.com|nature\.com|springer\.com/;

  if (tier1.test(domain)) return 7000;
  if (tier2.test(domain)) return 10000;
  return 20000; // Tier 3
}
