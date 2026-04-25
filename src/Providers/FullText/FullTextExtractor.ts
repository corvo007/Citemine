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
import { http } from "@/Lib/HttpClient";
import { validateDownloadUrl } from "@/Lib/UrlValidation";
import { pmcSelectors } from "./selectors/pmc";
import { z } from "zod";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { extractHtmlViaHttp } from "@/Providers/FullText/HtmlContentExtractor";
import { getPublisherByDoi } from "@/Lib/DoiPrefix";
import { isScopeMismatch } from "@/Lib/ProviderScope";

/**
 * PMC fetches succeed in 6-8s; failures stretch to 18s+ waiting for timeout.
 * Cap PMC requests tighter than the general html_scraper timeout (30s default)
 * since slow PMC responses overwhelmingly indicate "no PMC version".
 */
const PMC_TIMEOUT_MS = 10000;

/** Resolve doi.org URL to actual publisher URL via HEAD redirect */
async function resolveDoiUrl(url: string | null): Promise<string | null> {
  if (url == null) return null;
  try {
    const hostname = new URL(url).hostname;
    if (hostname !== "doi.org" && hostname !== "dx.doi.org") return url;
    const resp = await http.fetch(url, { method: "HEAD", redirect: "follow", timeout: 5000 });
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
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
): Promise<ExtractedFullText | null> {
  if (!globalConfig.enabled) return null;

  // Resolve doi.org redirects to actual publisher URL
  // If landingPageUrl is a doi.org URL and redirect fails, try resolving paper.doi directly
  let landingUrl = await resolveDoiUrl(paper.landingPageUrl);
  if (landingUrl == null && paper.doi != null) {
    const doiUrl = paper.doi.startsWith("http") ? paper.doi : `https://doi.org/${paper.doi}`;
    landingUrl = await resolveDoiUrl(doiUrl);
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

  const strategies =
    landingUrl != null ? getStrategiesForUrl(landingUrl) : domain != null ? getStrategiesForDomain(domain) : [];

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

      if (strategy.type === "api" && paper.doi != null && paper.doi !== "") {
        const config = providerMap.get(strategy.providerType);
        if (config == null) {
          log.warn({ module: "FullText" }, `API provider "${strategy.providerType}" not configured — skipping`);
          continue;
        }

        // Skip API providers that can't handle this DOI's publisher (e.g.
        // skip elsevier_api for a 10.1002/ Wiley DOI). Domain-based strategy
        // selection is usually correct, but acts as a safety net when the
        // landing URL/publisherDomain was misclassified.
        const publisher = getPublisherByDoi(paper.doi);
        if (isScopeMismatch(strategy.providerType, publisher)) {
          traceOpts?.tracer?.event("provider_skip", {
            pid: traceOpts.pid,
            tid: traceOpts.tid,
            attrs: {
              provider: strategy.providerType,
              reason: "publisher_mismatch",
              doi_publisher: publisher,
              doi_prefix: paper.doi.split("/")[0] ?? "",
            },
          });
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
        if (result == null || !result.success || !isValidContent(result.content)) {
          const pmcid = paper.pmcid ?? null;
          if (pmcid != null || paper.doi != null) {
            const pmcSpan = traceOpts?.tracer?.startSpan("ft:pmc", {
              kind: "tool",
              pid: traceOpts?.pid,
              tid: traceOpts?.tid,
            });
            try {
              const pmcResult = await tryPmcFallback(pmcid, paper.doi, providers);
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
          }
        }

        // Layer 4: Patchright browser fallback (JS rendering / Cloudflare) — last resort
        if (result == null || !result.success || !isValidContent(result.content)) {
          result = null;
          const scraperConfig = providerMap.get("html_scraper");
          if (scraperConfig != null) {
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
      log.warn(
        { module: "FullText" },
        `${strategy.type} failed for "${paper.title.slice(0, 50)}": ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
  }

  // Final PMC attempt for papers that had no html strategy (e.g. API-only publishers)
  const pmcid = paper.pmcid ?? null;
  if (pmcid != null || paper.doi != null) {
    const pmcSpan = traceOpts?.tracer?.startSpan("ft:pmc", { kind: "tool", pid: traceOpts?.pid, tid: traceOpts?.tid });
    try {
      const pmcResult = await tryPmcFallback(pmcid, paper.doi, providers);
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
  const totalText = content.abstract.length + content.sections.reduce((sum, s) => sum + s.text.length, 0);
  return totalText >= 500;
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

const pmcIdConvSchema = z.object({
  records: z.array(z.object({ pmcid: z.string().optional() }).passthrough()),
});

/** Extract via PMC: use provided pmcid, or look up via DOI if not available */
async function tryPmcFallback(
  knownPmcid: string | null,
  doi: string | null,
  providers: FullTextProviderConfig[],
): Promise<ExtractedFullText | null> {
  const scraperConfig = providers.find((p) => p.provider === "html_scraper" && p.enabled);
  if (scraperConfig == null) return null;

  try {
    let pmcid = knownPmcid;

    // If no pmcid provided, look up via DOI
    if (pmcid == null && doi != null) {
      const resp = await http.fetch(
        `https://www.ncbi.nlm.nih.gov/pmc/utils/idconv/v1.0/?ids=${encodeURIComponent(doi)}&format=json`,
        { timeout: 5000 },
      );
      if (!resp.ok) return null;
      const data = pmcIdConvSchema.parse(await resp.json());
      pmcid = data.records[0]?.pmcid ?? null;
    }

    if (pmcid == null) return null;

    const pmcUrl = `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmcid}/`;
    log.info({ module: "FullText" }, `Found PMC version: ${pmcid}, extracting HTML`);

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

    if (result.success && isValidContent(result.content)) return result.content;
    return null;
  } catch (err) {
    log.warn({ module: "FullText" }, `PMC fallback failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
