/**
 * Main full-text extraction orchestrator.
 * Dispatches to HTML or API extractors based on publisher strategy + provider config.
 * API keys come from Settings DB (fullTextProviders), not environment variables.
 */

import type { FullTextResult, ExtractedFullText, ApiStrategy } from "./Types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextProviderConfig, FullTextGlobalConfig } from "@/Types/Settings";
import { getStrategiesForUrl, getStrategiesForDomain, getStrategiesByDoiPrefix } from "./PublisherStrategies";
import { getApiExtractor } from "@/Lib/ProviderRouting/ProviderRegistry";
import { http } from "@/Lib/HttpClient";
import { resolveDoiUrl } from "@/Lib/Acquisition/DoiResolver";
import { validateDownloadUrl } from "@/Lib/Acquisition/UrlValidation";
import { pmcSelectors } from "./Selectors/Pmc";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { extractHtmlViaHttp } from "@/Providers/FullText/HtmlContentExtractor";
import { parsePmcXml } from "./ApiExtractor";
import { convertToContentRegions } from "./Types";
import { assessBodyPresence, isPaywallPreview } from "@/Lib/FullText/BodyPresence";
import { lookupEuropePmcByDoi } from "@/Providers/Search/PubMed";

/**
 * PMC fetches succeed in 6-8s; failures stretch to 18s+ waiting for timeout.
 * Cap PMC requests tighter than the general html_scraper timeout (30s default)
 * since slow PMC responses overwhelmingly indicate "no PMC version".
 */
const PMC_TIMEOUT_MS = 10000;
/** Publisher HTML when the html_scraper entry is absent; its own timeoutMs applies otherwise. */
const HTML_TIMEOUT_MS = 15000;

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
  minArticleWords: number,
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
  // SSRF guard: validate landingUrl before publisher requests.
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

  // Unknown publishers and API-only publishers still get lightweight generic HTML extraction.
  if (landingUrl != null && !strategies.some((strategy) => strategy.type === "html")) {
    strategies.push({
      type: "html",
      priority: 100,
      domainPattern: /.*/,
      selectors: { title: ["h1"], abstract: [], body: [], figures: [], references: [] },
    });
  }

  // Build lookup: providerType → config (only enabled + configured)
  const providerMap = new Map<string, FullTextProviderConfig>();
  for (const p of providers) {
    if (!p.enabled) continue;
    providerMap.set(p.provider, p);
  }

  // Shared by HTML and API-only/no-strategy paths. Never repeat the same PMC attempt.
  let pmcAttempted = false;
  const attemptPmc = async (): Promise<ExtractedFullText | null> => {
    if (pmcAttempted) return null;
    pmcAttempted = true;
    signal?.throwIfAborted();
    const span = traceOpts?.tracer?.startSpan("ft:pmc", { kind: "tool", pid: traceOpts.pid, tid: traceOpts.tid });
    try {
      const pmcid =
        paper.pmcid ??
        (paper.doi != null && paper.doi !== "" ? (await lookupEuropePmcByDoi(paper.doi, signal))?.pmcid : null);
      span?.setAttr("pmcid", pmcid ?? "unavailable");
      const content =
        pmcid != null && pmcid !== "" ? await tryPmcFallback(pmcid, providers, minArticleWords, signal) : null;
      span?.setStatus(content ? "ok" : "error");
      return content;
    } catch (err) {
      span?.setStatus("error");
      signal?.throwIfAborted();
      log.warn({ module: "FullText" }, `PMC fallback failed: ${String(err)}`);
      return null;
    } finally {
      span?.end();
    }
  };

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
          const httpContent = await extractHtmlViaHttp(
            landingUrl,
            minArticleWords,
            strategy.selectors.body[0],
            providerMap.get("html_scraper")?.timeoutMs ?? HTML_TIMEOUT_MS,
            signal,
          );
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
          httpSpan?.setStatus(
            result?.success === true && isValidContent(result.content, minArticleWords) ? "ok" : "error",
          );
        } catch (err) {
          httpSpan?.setStatus("error");
          throw err;
        } finally {
          httpSpan?.end();
        }

        // Independent PMC recovery remains available after publisher HTTP failure.
        if (result == null || !result.success || !isValidContent(result.content, minArticleWords)) {
          const pmc = await attemptPmc();
          if (pmc != null) return pmc;
        }
      }

      if (result?.success === true && isValidContent(result.content, minArticleWords)) {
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

  // Also reached after API errors, DOI resolution failures and unknown publishers.
  const pmc = await attemptPmc();
  if (pmc != null) return pmc;

  if (globalConfig.fallbackToPdf) {
    log.info({ module: "FullText" }, `All strategies failed, falling back to PDF for "${paper.title.slice(0, 50)}"`);
  }

  return null;
}

async function tryExtractFromApi(
  doi: string,
  strategy: ApiStrategy,
  providerConfig: FullTextProviderConfig,
): Promise<FullTextResult> {
  return getApiExtractor()({ doi, providerConfig, endpoint: strategy.endpoint, timeoutMs: providerConfig.timeoutMs });
}

/** Extracted structured text counts as the article: long enough, and not a paywall preview page. */
export function isValidContent(content: ExtractedFullText, minArticleWords: number): boolean {
  const regions = convertToContentRegions(content);
  return (
    assessBodyPresence(regions, minArticleWords, content.abstract).bodyPresent &&
    !isPaywallPreview(regions, minArticleWords)
  );
}

/** Check if a paper has potential full-text extraction support */
export function canExtractFullText(paper: NormalizedPaper): boolean {
  return [paper.landingPageUrl, paper.doi, paper.pmcid, paper.arxivId].some((value) => value != null && value !== "");
}

// ── PMC fallback ──────────────────────────────────────────────────

/**
 * Accept standard JATS and PDF-text JATS, then try lightweight PMC HTML.
 * XML access is independent of publisher/browser configuration.
 */
async function tryPmcFallback(
  pmcid: string,
  providers: FullTextProviderConfig[],
  minArticleWords: number,
  signal?: AbortSignal,
): Promise<ExtractedFullText | null> {
  const scraperConfig = providers.find((p) => p.provider === "html_scraper" && p.enabled);
  if (!/^PMC\d+$/.test(pmcid)) return null;
  const timeoutMs = Math.min(scraperConfig?.timeoutMs ?? PMC_TIMEOUT_MS, PMC_TIMEOUT_MS);

  try {
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`;
    const response = await http.fetch(url, { timeout: timeoutMs, signal });
    if (response.ok) {
      const result = parsePmcXml(await response.text(), pmcid);
      signal?.throwIfAborted();
      if (result.success && isValidContent(result.content, minArticleWords)) return result.content;
    } else log.debug({ module: "FullText" }, `PMC XML HTTP ${response.status}: ${pmcid}`);
  } catch (err) {
    signal?.throwIfAborted();
    log.debug({ module: "FullText" }, `PMC XML failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  signal?.throwIfAborted();

  try {
    const pmcUrl = `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`;
    log.info({ module: "FullText" }, `Extracting PMC HTML: ${pmcid}`);

    const content = await extractHtmlViaHttp(pmcUrl, minArticleWords, pmcSelectors.body[0], timeoutMs, signal);
    if (content != null) {
      const result: ExtractedFullText = {
        ...content,
        abstract: "",
        figures: [],
        references: [],
        source: "html",
        sourceUrl: pmcUrl,
      };
      if (isValidContent(result, minArticleWords)) return result;
    }
    return null;
  } catch (err) {
    signal?.throwIfAborted();
    log.warn({ module: "FullText" }, `PMC fallback failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
