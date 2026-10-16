/**
 * Main full-text extraction orchestrator.
 * Dispatches to HTML or API extractors based on publisher strategy + provider config.
 * API keys come from Settings DB (fullTextProviders), not environment variables.
 */

import type { FullTextResult, ExtractedFullText, HtmlStrategy, ApiStrategy } from "./types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextProviderConfig, FullTextGlobalConfig } from "@/Types/Settings";
import { getStrategiesForUrl, getStrategiesForDomain, getStrategiesByDoiPrefix } from "./PublisherStrategies";
import { getHtmlExtractor, getApiExtractor } from "@/Lib/ProviderRegistry";
import { http } from "@/Lib/HttpClient";
import { validateDownloadUrl } from "@/Lib/UrlValidation";
import { pmcSelectors } from "./selectors/pmc";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { extractHtmlViaHttp } from "@/Providers/FullText/HtmlContentExtractor";
import { hasArticleBody, parsePmcXml } from "./ApiExtractor";

/**
 * PMC fetches succeed in 6-8s; failures stretch to 18s+ waiting for timeout.
 * Cap PMC requests tighter than the general html_scraper timeout (30s default)
 * since slow PMC responses overwhelmingly indicate "no PMC version".
 */
const PMC_TIMEOUT_MS = 10000;

/** Resolve doi.org URL to actual publisher URL via HEAD redirect */
async function resolveDoiUrl(url: string | null, signal?: AbortSignal): Promise<string | null> {
  if (url == null) return null;
  try {
    const hostname = new URL(url).hostname;
    if (hostname !== "doi.org" && hostname !== "dx.doi.org") return url;
    const resp = await http.fetch(url, { method: "HEAD", redirect: "follow", timeout: 5000, signal });
    const resolved = resp.url;
    // If redirect landed back on doi.org (no redirect), return null so caller falls back to publisherDomain
    const resolvedHost = new URL(resolved).hostname;
    if (resolvedHost === "doi.org" || resolvedHost === "dx.doi.org") return null;
    return resolved;
  } catch (err) {
    log.debug({ module: "FullText" }, `DOI resolve failed for ${url}: ${err instanceof Error ? err.message : err}`);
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
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
  signal?: AbortSignal,
): Promise<ExtractedFullText | null> {
  if (!globalConfig.enabled) return null;

  // Resolve doi.org redirects to actual publisher URL
  // If landingPageUrl is a doi.org URL and redirect fails, try resolving paper.doi directly
  let landingUrl = await resolveDoiUrl(paper.landingPageUrl, signal);
  if (landingUrl == null && paper.doi != null) {
    const doiUrl = paper.doi.startsWith("http") ? paper.doi : `https://doi.org/${paper.doi}`;
    if (doiUrl !== paper.landingPageUrl) {
      landingUrl = await resolveDoiUrl(doiUrl, signal);
    }
  }
  // arXiv fallback: if no landing URL resolved but we have arxivId, use ar5iv directly
  if (landingUrl == null && paper.arxivId != null) {
    const cleanId = paper.arxivId.replace(/v\d+$/, ""); // strip version suffix
    landingUrl = `https://ar5iv.labs.arxiv.org/html/${cleanId}`;
  }
  // SSRF guard: validate landingUrl before browser navigation or API calls
  if (landingUrl != null) {
    try {
      validateDownloadUrl(landingUrl);
    } catch {
      log.warn({ module: "FullText" }, `SSRF blocked: ${landingUrl}`);
      landingUrl = null;
    }
  }
  const domain = landingUrl != null ? extractDomainFromUrl(landingUrl) : paper.publisherDomain;

  let strategies =
    landingUrl != null ? getStrategiesForUrl(landingUrl) : domain != null ? getStrategiesForDomain(domain) : [];

  // DOI prefix fallback: if domain doesn't match any strategy, try routing by publisher
  if (strategies.length === 0 && paper.doi != null) {
    strategies = getStrategiesByDoiPrefix(paper.doi);
  }

  if (strategies.length === 0) return null;

  // Build lookup: providerType → config (only enabled + configured)
  const providerMap = new Map<string, FullTextProviderConfig>();
  for (const p of providers) {
    if (!p.enabled) continue;
    providerMap.set(p.provider, p);
  }

  for (const strategy of strategies) {
    if (signal?.aborted === true) return null;
    try {
      let result: FullTextResult | null = null;

      if (strategy.type === "api" && paper.doi != null && paper.doi !== "") {
        const config = providerMap.get(strategy.providerType);
        if (config == null) {
          log.warn({ module: "FullText" }, `API provider "${strategy.providerType}" not configured — skipping`);
          continue;
        }

        const sp = traceOpts?.tracer?.startSpan(`ft:api:${strategy.providerType}`, {
          kind: "tool",
          pid: traceOpts.pid,
          tid: traceOpts.tid,
          attrs: { doi: paper.doi },
        });
        try {
          result = await tryExtractFromApi(paper.doi, strategy, config);
          sp?.setAttr("success", result?.success ?? false);
          sp?.setStatus(result?.success === true ? "ok" : "error");
        } catch (err) {
          sp?.setStatus("error");
          throw err;
        } finally {
          sp?.end();
        }
      } else if (strategy.type === "html" && landingUrl != null) {
        // Layer 1+2: HTTP + Defuddle (fast, no browser)
        const httpSpan = traceOpts?.tracer?.startSpan("ft:html:http", {
          kind: "tool",
          pid: traceOpts.pid,
          tid: traceOpts.tid,
          attrs: { url: landingUrl.slice(0, 80) },
        });
        try {
          const httpContent = await extractHtmlViaHttp(landingUrl, strategy.selectors.body[0]);
          if (httpContent != null) {
            result = {
              success: true,
              content: {
                title: httpContent.title,
                abstract: "",
                sections: httpContent.sections,
                figures: [],
                references: [],
                source: "html",
                sourceUrl: landingUrl,
                markdown: httpContent.markdown,
              },
            };
          }
          httpSpan?.setAttr("success", result?.success ?? false);
          httpSpan?.setStatus(result?.success === true && isValidContent(result.content) ? "ok" : "error");
        } catch (err) {
          httpSpan?.setStatus("error");
          throw err;
        } finally {
          httpSpan?.end();
        }

        // Layer 3: PMC fallback BEFORE browser — PMC is fast (8-9s, ~100% success)
        // while browser is slow (18s+) and often fails. Try PMC first.
        // Only attempt when PMCID is known from search (PubMed/Europe PMC return
        // it directly). Skipping the idconv DOI→PMCID lookup avoids ~1-5s waste
        // on the majority of papers that have no PMC version.
        if (result == null || !result.success || !isValidContent(result.content)) {
          if (paper.pmcid != null) {
            const pmcSpan = traceOpts?.tracer?.startSpan("ft:pmc", {
              kind: "tool",
              pid: traceOpts?.pid,
              tid: traceOpts?.tid,
              attrs: { pmcid: paper.pmcid },
            });
            try {
              const pmcResult = await tryPmcFallback(paper.pmcid, providers, signal);
              pmcSpan?.setAttr("success", pmcResult != null);
              pmcSpan?.setStatus(pmcResult != null ? "ok" : "error");
              if (pmcResult != null) {
                log.info({ module: "FullText" }, `PMC success for "${paper.title.slice(0, 50)}"`);
                return pmcResult;
              }
            } catch (err) {
              pmcSpan?.setStatus("error");
              throw err;
            } finally {
              pmcSpan?.end();
            }
          } else {
            traceOpts?.tracer?.event("ft:pmc:skip", {
              pid: traceOpts.pid,
              tid: traceOpts.tid,
              attrs: { reason: "no_pmcid", doi: paper.doi },
            });
          }
        }

        // Layer 4: Patchright browser fallback (JS rendering / Cloudflare) — last resort
        if (result == null || !result.success || !isValidContent(result.content)) {
          result = null;
          const scraperConfig = providerMap.get("html_scraper");
          const browserEnabled = scraperConfig?.provider === "html_scraper" && scraperConfig.browserFallback === true;
          if (scraperConfig != null && browserEnabled) {
            const capsolverApiKey =
              scraperConfig.provider === "html_scraper" && scraperConfig.capsolverApiKey
                ? scraperConfig.capsolverApiKey
                : undefined;
            const brSpan = traceOpts?.tracer?.startSpan("ft:html:browser", {
              kind: "tool",
              pid: traceOpts?.pid,
              tid: traceOpts?.tid,
              attrs: { url: landingUrl.slice(0, 80) },
            });
            try {
              result = await tryExtractFromHtml(landingUrl, strategy, scraperConfig.timeoutMs, capsolverApiKey);
              brSpan?.setAttr("success", result?.success ?? false);
              brSpan?.setStatus(result?.success === true ? "ok" : "error");
            } catch (err) {
              brSpan?.setStatus("error");
              throw err;
            } finally {
              brSpan?.end();
            }
          }
        }
      }

      if (result?.success === true && isValidContent(result.content)) {
        log.info({ module: "FullText" }, `Success via ${strategy.type} for "${paper.title.slice(0, 50)}"`);
        return result.content;
      }
    } catch (err) {
      signal?.throwIfAborted();
      log.warn(
        { module: "FullText" },
        `${strategy.type} failed for "${paper.title.slice(0, 50)}": ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
  }

  // Final PMC attempt for papers that had no html strategy (e.g. API-only publishers).
  // Same PMCID-only gating: skip the DOI→PMCID idconv lookup, since most papers
  // here lack PMC content and idconv adds 1-5s of waste per query.
  if (paper.pmcid != null) {
    const pmcSpan = traceOpts?.tracer?.startSpan("ft:pmc", {
      kind: "tool",
      pid: traceOpts?.pid,
      tid: traceOpts?.tid,
      attrs: { pmcid: paper.pmcid },
    });
    try {
      const pmcResult = await tryPmcFallback(paper.pmcid, providers, signal);
      pmcSpan?.setAttr("success", pmcResult != null);
      pmcSpan?.setStatus(pmcResult != null ? "ok" : "error");
      if (pmcResult != null) {
        log.info({ module: "FullText" }, `PMC fallback success for "${paper.title.slice(0, 50)}"`);
        return pmcResult;
      }
    } catch (err) {
      pmcSpan?.setStatus("error");
      throw err;
    } finally {
      pmcSpan?.end();
    }
  } else if (paper.doi != null) {
    traceOpts?.tracer?.event("ft:pmc:skip", {
      pid: traceOpts?.pid,
      tid: traceOpts?.tid,
      attrs: { reason: "no_pmcid", doi: paper.doi },
    });
  }

  if (globalConfig.fallbackToPdf) {
    log.info({ module: "FullText" }, `All strategies failed, falling back to PDF for "${paper.title.slice(0, 50)}"`);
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
  const totalText =
    content.markdown != null
      ? content.markdown.length
      : content.abstract.length + content.sections.reduce((sum, s) => sum + s.text.length, 0);
  return totalText >= 5000 && hasArticleBody(content);
}

/** Check if a paper has potential full-text extraction support */
export function canExtractFullText(paper: NormalizedPaper): boolean {
  if (paper.landingPageUrl != null && paper.landingPageUrl !== "")
    return getStrategiesForUrl(paper.landingPageUrl).length > 0;
  if (paper.publisherDomain != null && paper.publisherDomain !== "")
    return getStrategiesForDomain(paper.publisherDomain).length > 0;
  return false;
}

// ── PMC fallback ──────────────────────────────────────────────────

/**
 * Recover PMC PDF-only articles from JATS preformat, otherwise retain PMC HTML.
 * Returns null if no html_scraper provider is configured or extraction fails.
 *
 * Note: caller must pre-filter for paper.pmcid != null. We removed the
 * historic DOI→PMCID idconv lookup because most papers lack PMC content and
 * the lookup added 1-5s of waste per query. PubMed/Europe PMC search results
 * already include the pmcid field directly.
 */
async function tryPmcFallback(
  pmcid: string,
  providers: FullTextProviderConfig[],
  signal?: AbortSignal,
): Promise<ExtractedFullText | null> {
  const scraperConfig = providers.find((p) => p.provider === "html_scraper" && p.enabled);
  if (scraperConfig == null || !/^PMC\d+$/.test(pmcid)) return null;

  try {
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`;
    const response = await http.fetch(url, { timeout: Math.min(scraperConfig.timeoutMs, PMC_TIMEOUT_MS), signal });
    if (response.ok) {
      const result = parsePmcXml(await response.text(), pmcid, true);
      signal?.throwIfAborted();
      if (result.success && isValidContent(result.content)) return result.content;
    }
  } catch (err) {
    signal?.throwIfAborted();
    log.debug({ module: "FullText" }, `PMC XML failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  signal?.throwIfAborted();

  try {
    const pmcUrl = `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmcid}/`;
    log.info({ module: "FullText" }, `Extracting PMC HTML: ${pmcid}`);

    const capsolverApiKey =
      scraperConfig.provider === "html_scraper" && scraperConfig.capsolverApiKey
        ? scraperConfig.capsolverApiKey
        : undefined;

    const result = await getHtmlExtractor()({
      url: pmcUrl,
      selectors: pmcSelectors,
      timeoutMs: Math.min(scraperConfig.timeoutMs, PMC_TIMEOUT_MS),
      capsolverApiKey,
    });

    signal?.throwIfAborted();
    if (result.success && isValidContent(result.content)) return result.content;
    return null;
  } catch (err) {
    signal?.throwIfAborted();
    log.warn({ module: "FullText" }, `PMC fallback failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
