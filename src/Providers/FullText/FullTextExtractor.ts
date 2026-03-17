/**
 * Main full-text extraction orchestrator.
 * Dispatches to HTML or API extractors based on publisher strategy + provider config.
 * API keys come from Settings DB (fullTextProviders), not environment variables.
 */

import type { FullTextResult, ExtractedFullText, HtmlStrategy, ApiStrategy } from "./types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextProviderConfig, FullTextGlobalConfig } from "@/Types/Settings";
import { getStrategiesForUrl, getStrategiesForDomain } from "./PublisherStrategies";

/**
 * Try to extract full text from a paper.
 * Walks strategies in priority order; for API strategies, finds the matching
 * provider config (with credentials) from Settings. Skips disabled / unconfigured providers.
 */
export async function tryExtractFullText(
  paper: NormalizedPaper,
  globalConfig: FullTextGlobalConfig,
  providers: FullTextProviderConfig[],
): Promise<ExtractedFullText | null> {
  if (!globalConfig.enabled) return null;

  const strategies = paper.landingPageUrl
    ? getStrategiesForUrl(paper.landingPageUrl)
    : paper.publisherDomain
      ? getStrategiesForDomain(paper.publisherDomain)
      : [];

  if (strategies.length === 0) return null;

  // Build lookup: providerType → config (only enabled + configured)
  const providerMap = new Map<string, FullTextProviderConfig>();
  for (const p of providers) {
    if (!p.enabled) continue;
    providerMap.set(p.provider, p);
  }

  for (const strategy of strategies) {
    try {
      let result: FullTextResult | null = null;

      if (strategy.type === "api" && paper.doi) {
        const apiStrategy = strategy as ApiStrategy;
        const config = providerMap.get(apiStrategy.providerType);
        if (config == null) continue; // provider not configured or disabled

        result = await tryExtractFromApi(paper.doi, apiStrategy, config);
      } else if (strategy.type === "html" && paper.landingPageUrl) {
        const htmlStrategy = strategy as HtmlStrategy;
        const scraperConfig = providerMap.get("html_scraper");
        if (scraperConfig == null) continue; // HTML scraper disabled

        result = await tryExtractFromHtml(paper.landingPageUrl, htmlStrategy, scraperConfig.timeoutMs);
      }

      if (result?.success && isValidContent(result.content)) {
        console.log(`[FullText] Success via ${strategy.type} for "${paper.title.slice(0, 50)}"`);
        return result.content;
      }
    } catch (err) {
      console.warn(
        `[FullText] ${strategy.type} failed for "${paper.title.slice(0, 50)}": ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
  }

  if (globalConfig.fallbackToPdf) {
    console.log(`[FullText] All strategies failed, falling back to PDF for "${paper.title.slice(0, 50)}"`);
  }

  return null;
}

async function tryExtractFromHtml(url: string, strategy: HtmlStrategy, timeoutMs: number): Promise<FullTextResult> {
  const { extractFromHtml } = await import("./HtmlExtractor");
  return extractFromHtml({ url: rewriteToHtmlUrl(url), selectors: strategy.selectors, timeoutMs });
}

/** Rewrite URLs to HTML-friendly versions (e.g., arXiv → ar5iv) */
function rewriteToHtmlUrl(url: string): string {
  // arxiv.org/abs/2301.00234 → ar5iv.labs.arxiv.org/html/2301.00234
  const arxivMatch = url.match(/arxiv\.org\/(?:abs|pdf)\/(\d+\.\d+)/);
  if (arxivMatch) return `https://ar5iv.labs.arxiv.org/html/${arxivMatch[1]}`;

  return url;
}

async function tryExtractFromApi(
  doi: string,
  strategy: ApiStrategy,
  providerConfig: FullTextProviderConfig,
): Promise<FullTextResult> {
  const { extractFromApi } = await import("./ApiExtractor");
  return extractFromApi({ doi, providerConfig, endpoint: strategy.endpoint, timeoutMs: providerConfig.timeoutMs });
}

function isValidContent(content: ExtractedFullText): boolean {
  const totalText = content.abstract.length + content.sections.reduce((sum, s) => sum + s.text.length, 0);
  return totalText >= 500;
}

/** Check if a paper has potential full-text extraction support */
export function canExtractFullText(paper: NormalizedPaper): boolean {
  if (paper.landingPageUrl) return getStrategiesForUrl(paper.landingPageUrl).length > 0;
  if (paper.publisherDomain) return getStrategiesForDomain(paper.publisherDomain).length > 0;
  return false;
}
