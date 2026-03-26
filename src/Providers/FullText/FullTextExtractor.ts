/**
 * Main full-text extraction orchestrator.
 * Dispatches to HTML or API extractors based on publisher strategy + provider config.
 * API keys come from Settings DB (fullTextProviders), not environment variables.
 */

import type { FullTextResult, ExtractedFullText, HtmlStrategy, ApiStrategy } from "./types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextProviderConfig, FullTextGlobalConfig } from "@/Types/Settings";
import { getStrategiesForUrl, getStrategiesForDomain } from "./PublisherStrategies";
import { getHtmlExtractor, getApiExtractor } from "@/Lib/ProviderRegistry";

/** Resolve doi.org URL to actual publisher URL via HEAD redirect */
async function resolveDoiUrl(url: string | null): Promise<string | null> {
  if (url == null) return null;
  try {
    const hostname = new URL(url).hostname;
    if (hostname !== "doi.org" && hostname !== "dx.doi.org") return url;
    const resp = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(5000) });
    const resolved = resp.url;
    // If redirect landed back on doi.org (no redirect), return null so caller falls back to publisherDomain
    const resolvedHost = new URL(resolved).hostname;
    if (resolvedHost === "doi.org" || resolvedHost === "dx.doi.org") return null;
    return resolved;
  } catch {
    // On timeout/error, return null so caller falls back to publisherDomain
    return null;
  }
}

function extractDomainFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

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

  // Resolve doi.org redirects to actual publisher URL
  // If landingPageUrl is a doi.org URL and redirect fails, try resolving paper.doi directly
  let landingUrl = await resolveDoiUrl(paper.landingPageUrl);
  if (landingUrl == null && paper.doi != null) {
    const doiUrl = paper.doi.startsWith("http") ? paper.doi : `https://doi.org/${paper.doi}`;
    landingUrl = await resolveDoiUrl(doiUrl);
  }
  const domain = landingUrl != null ? extractDomainFromUrl(landingUrl) : paper.publisherDomain;

  const strategies = landingUrl ? getStrategiesForUrl(landingUrl) : domain ? getStrategiesForDomain(domain) : [];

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
        const config = providerMap.get(strategy.providerType);
        if (config == null) continue;

        result = await tryExtractFromApi(paper.doi, strategy, config);
      } else if (strategy.type === "html" && landingUrl != null) {
        const scraperConfig = providerMap.get("html_scraper");
        if (scraperConfig == null) {
          console.warn("[FullText] html_scraper provider not configured — skipping HTML strategy");
          continue;
        }

        const capsolverApiKey =
          scraperConfig.provider === "html_scraper" && scraperConfig.capsolverApiKey
            ? scraperConfig.capsolverApiKey
            : undefined;
        result = await tryExtractFromHtml(landingUrl, strategy, scraperConfig.timeoutMs, capsolverApiKey);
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

async function tryExtractFromHtml(
  url: string,
  strategy: HtmlStrategy,
  timeoutMs: number,
  capsolverApiKey?: string,
): Promise<FullTextResult> {
  return getHtmlExtractor()({ url: rewriteToHtmlUrl(url), selectors: strategy.selectors, timeoutMs, capsolverApiKey });
}

/** Rewrite URLs to HTML-friendly versions (e.g., arXiv → ar5iv) */
function rewriteToHtmlUrl(url: string): string {
  // arxiv.org/abs/2301.00234 → ar5iv.labs.arxiv.org/html/2301.00234
  const arxivMatch = url.match(/arxiv\.org\/(?:abs|pdf)\/(\d+\.\d+)/);
  if (arxivMatch) return `https://ar5iv.labs.arxiv.org/html/${arxivMatch[1]}`;

  // MDPI article pages are already full-text (no URL rewrite needed)
  return url;
}

async function tryExtractFromApi(
  doi: string,
  strategy: ApiStrategy,
  providerConfig: FullTextProviderConfig,
): Promise<FullTextResult> {
  return getApiExtractor()({ doi, providerConfig, endpoint: strategy.endpoint, timeoutMs: providerConfig.timeoutMs });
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
