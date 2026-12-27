/**
 * Main full-text extraction orchestrator.
 * Dispatches to HTML or API extractors based on publisher strategy + provider config.
 * API keys come from Settings DB (fullTextProviders), not environment variables.
 */

import type { FullTextResult, ExtractedFullText, ApiStrategy } from "./Types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextProviderConfig, FullTextGlobalConfig } from "@/Types/ProviderSettings";
import { getStrategiesForUrl, getStrategiesForDomain, getStrategiesByDoiPrefix } from "./PublisherStrategies";
import { findFullTextProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { http } from "@/Lib/HttpClient";
import { resolveDoiUrl } from "@/Lib/Acquisition/DoiResolver";
import { validateDownloadUrl } from "@/Lib/Acquisition/UrlValidation";
import { pmcSelectors } from "./Selectors/Pmc";
import {
  attemptProvider,
  type AttemptOptions,
  type ProviderAttempt,
  type TraceOpts,
} from "@/Lib/Pipeline/ProviderAttempt";
import { ok, fail, type Result } from "@/Lib/Result";
import { log } from "@/Lib/Logger";
import { extractHtmlViaHttp } from "@/Providers/FullText/HtmlContentExtractor";
import { parsePmcXml } from "@/Providers/FullText/JatsXml";
import { convertToContentRegions } from "./Types";
import { assessBodyPresence, isPaywallPreview } from "@/Lib/FullText/BodyPresence";
import { urlHostname } from "@/Lib/Acquisition/UrlHost";
import { lookupEuropePmcByDoi } from "@/Providers/Clients/EuropePmc";

/**
 * PMC fetches succeed in 6-8s; failures stretch to 18s+ waiting for timeout.
 * Cap PMC requests tighter than the general html_scraper timeout (30s default)
 * since slow PMC responses overwhelmingly indicate "no PMC version".
 */
const PMC_TIMEOUT_MS = 10000;
/** Publisher HTML when the html_scraper entry is absent; its own timeoutMs applies otherwise. */
const HTML_TIMEOUT_MS = 15000;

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
  traceOpts?: TraceOpts,
  signal?: AbortSignal,
  /** Every API, publisher-HTML and PMC attempt is appended here, so a caller can say why full text failed. */
  attempts?: ProviderAttempt[],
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
  // Scheme guard: ensure landingUrl is a valid HTTP(S) URL before publisher requests.
  if (landingUrl != null) {
    try {
      validateDownloadUrl(landingUrl);
    } catch (err) {
      log.warn(
        { module: "FullText" },
        `Invalid landing URL scheme (${err instanceof Error ? err.message : String(err)}): ${landingUrl}`,
      );
      landingUrl = null;
    }
  }
  const domain = landingUrl != null ? urlHostname(landingUrl) : paper.publisherDomain;

  // Build lookup: providerType → config (only enabled + registered) BEFORE selecting strategies (M7)
  const providerMap = new Map<string, FullTextProviderConfig>();
  const enabledApiProviders = new Set<string>();
  for (const p of providers) {
    if (!p.enabled) continue;
    if (p.provider !== "html_scraper" && findFullTextProvider(p.provider) == null) {
      log.warn({ module: "FullText" }, `Skipping unloaded full-text provider "${p.provider}"`);
      continue;
    }
    providerMap.set(p.provider, p);
    if (p.provider !== "html_scraper") enabledApiProviders.add(p.provider);
  }
  const htmlExplicitEntry = providers.find((p) => p.provider === "html_scraper");
  const htmlEnabled = htmlExplicitEntry == null || htmlExplicitEntry.enabled;

  let strategies =
    landingUrl != null
      ? getStrategiesForUrl(landingUrl, enabledApiProviders)
      : domain != null
        ? getStrategiesForDomain(domain, enabledApiProviders)
        : [];

  // DOI prefix fallback: merge applicable DOI strategies if domain matched no API/HTML strategy
  if (paper.doi != null && (strategies.length === 0 || !strategies.some((s) => s.type === "api"))) {
    const doiStrategies = getStrategiesByDoiPrefix(paper.doi, enabledApiProviders);
    const seenApi = new Set(strategies.flatMap((s) => (s.type === "api" ? [`${s.providerType}:${s.endpoint}`] : [])));
    const hasHtml = strategies.some((s) => s.type === "html");
    for (const ds of doiStrategies) {
      if (ds.type === "api") {
        const key = `${ds.providerType}:${ds.endpoint}`;
        if (!seenApi.has(key)) {
          seenApi.add(key);
          strategies.push(ds);
        }
      } else if (!hasHtml) {
        strategies.push(ds);
      }
    }
    strategies.sort((a, b) => a.priority - b.priority);
  }

  if (!htmlEnabled) {
    strategies = strategies.filter((s) => s.type !== "html");
  } else if (landingUrl != null && !strategies.some((strategy) => strategy.type === "html")) {
    // Unknown publishers and API-only publishers still get lightweight generic HTML extraction when enabled.
    strategies.push({
      type: "html",
      priority: 100,
      domainPattern: /.*/,
      selectors: { title: ["h1"], abstract: [], body: [], figures: [], references: [] },
    });
  }

  const attempt = <T>(
    provider: string,
    span: string,
    attrs: AttemptOptions["attrs"],
    run: Parameters<typeof attemptProvider<T>>[1],
  ) =>
    attemptProvider<T>(
      { provider, stage: "full_text", span, module: "FullText", traceOpts, attrs, attempts, quiet: true },
      run,
    );

  // Shared by HTML and API-only/no-strategy paths. Never repeat the same PMC attempt.
  let pmcAttempted = false;
  const attemptPmc = async (): Promise<ExtractedFullText | null> => {
    if (pmcAttempted) return null;
    pmcAttempted = true;
    signal?.throwIfAborted();
    try {
      const result = await attempt<ExtractedFullText>("pmc", "ft:pmc", {}, async (span) => {
        const pmcid =
          paper.pmcid ??
          (paper.doi != null && paper.doi !== "" ? (await lookupEuropePmcByDoi(paper.doi, signal))?.pmcid : null);
        span?.setAttr("pmcid", pmcid ?? "unavailable");
        if (pmcid == null || pmcid === "") return fail(new Error("no PMCID"));
        const content = await tryPmcFallback(pmcid, providers, minArticleWords, signal);
        return content != null ? ok(content) : fail(new Error(`no usable PMC text for ${pmcid}`));
      });
      return result.ok ? result.data : null;
    } catch (err) {
      signal?.throwIfAborted();
      log.warn({ module: "FullText" }, `PMC fallback failed: ${String(err)}`);
      return null;
    }
  };

  /** Only content long enough and not a paywall preview counts as the article. */
  const accepted = (result: FullTextResult | null): Result<ExtractedFullText> => {
    if (result == null) return fail(new Error("no article text"));
    if (!result.success) return fail(new Error(result.error));
    return isValidContent(result.content, minArticleWords)
      ? ok(result.content)
      : fail(new Error("body too short or paywall preview"));
  };

  for (const strategy of strategies) {
    signal?.throwIfAborted();
    try {
      let result: Result<ExtractedFullText> | null = null;

      if (strategy.type === "api" && paper.doi != null && paper.doi !== "") {
        const config = providerMap.get(strategy.providerType);
        if (config == null) {
          log.warn({ module: "FullText" }, `API provider "${strategy.providerType}" not configured — skipping`);
          continue;
        }
        const doi = paper.doi;
        result = await attempt<ExtractedFullText>(
          strategy.providerType,
          `ft:api:${strategy.providerType}`,
          { doi },
          async () => accepted(await tryExtractFromApi(doi, strategy, config, signal)),
        );
      } else if (strategy.type === "html" && landingUrl != null) {
        // Layer 1+2: HTTP + Defuddle (fast, no browser)
        const url = landingUrl;
        result = await attempt<ExtractedFullText>("html", "ft:html:http", { url: url.slice(0, 80) }, async () => {
          const httpContent = await extractHtmlViaHttp(
            url,
            minArticleWords,
            strategy.selectors.body[0],
            providerMap.get("html_scraper")?.timeoutMs ?? HTML_TIMEOUT_MS,
            signal,
          );
          if (httpContent == null) return accepted(null);
          return accepted({
            success: true,
            content: {
              title: httpContent.title,
              abstract: "",
              sections: httpContent.sections,
              figures: [],
              references: [],
              source: "html",
              sourceUrl: url,
              markdown: httpContent.markdown,
            },
          });
        });

        // Independent PMC recovery remains available after publisher HTTP failure.
        if (!result.ok) {
          const pmc = await attemptPmc();
          if (pmc != null) return pmc;
        }
      }

      if (result?.ok === true) {
        log.info({ module: "FullText" }, `Success via ${strategy.type} for "${paper.title.slice(0, 50)}"`);
        return result.data;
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
  signal?: AbortSignal,
): Promise<FullTextResult> {
  const adapter = findFullTextProvider(strategy.providerType);
  if (adapter == null) {
    return { success: false, error: `Full-text provider "${strategy.providerType}" is not loaded` };
  }
  return adapter.extract({
    doi,
    providerConfig,
    endpoint: strategy.endpoint,
    timeoutMs: providerConfig.timeoutMs,
    signal,
  });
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
