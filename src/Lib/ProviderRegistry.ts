/**
 * Typed provider registry — replaces dynamic imports throughout the codebase.
 *
 * Each provider category has:
 *   - A factory type matching the normalized calling convention
 *   - A Map-based registry
 *   - register + get functions (get throws on missing key)
 *
 * `registerAllProviders()` statically imports every provider and registers it.
 */

import type {
  SearchProviderConfig,
  OcrProviderConfig,
  DownloadProviderConfig,
  PdfSourceProviderConfig,
} from "@/Types/Settings";
import type { NormalizedPaper, ContentRegion } from "@/Types/Retrieval";
import type { QueryPlan } from "@/Types/Query";
import type { FullTextResult, HtmlExtractionInput, ApiExtractionInput } from "@/Providers/FullText/types";

// Provider imports (static — replaces all dynamic imports)
import { searchS2Bulk } from "@/Providers/Search/SemanticScholar";
import { normalizeS2Paper } from "@/Providers/Search/SemanticScholar";
import { searchS2Browser } from "@/Providers/Search/SemanticScholarBrowser";
import { searchCrossRef } from "@/Providers/Search/CrossRef";
import { searchOpenAlex, invertAbstract } from "@/Providers/Search/OpenAlex";
import { searchArxiv } from "@/Providers/Search/ArXiv";
import { normalizeArxivEntry } from "@/Providers/Search/ArXiv";
import { searchArxivBrowser } from "@/Providers/Search/ArXivBrowser";
import { searchPubMed } from "@/Providers/Search/PubMed";
import { normalizeEuropePmcEntry } from "@/Providers/Search/PubMed";
import { searchBioRxiv } from "@/Providers/Search/BioRxiv";
import { searchGoogleScholar } from "@/Providers/Search/GoogleScholar";
import { normalizeGoogleScholarEntry } from "@/Providers/Search/GoogleScholar";
import { searchCore } from "@/Providers/Search/Core";
import { buildArxivQuery, buildEuropePmcQuery, buildGoogleScholarQuery } from "@/Lib/QueryBuilder";
import { downloadWithFetch } from "@/Providers/Download/FetchDownload";
import { downloadWithBrowser } from "@/Providers/Download/BrowserDownload";
import { parsePdfWithPaddleOcr } from "@/Providers/OCR/PaddleOCR";
import { parsePdfWithMineru } from "@/Providers/OCR/Mineru";
import { parsePdfWithGlmOcr } from "@/Providers/OCR/GlmOcr";
import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { extractFromHtml } from "@/Providers/FullText/HtmlExtractor";
import { extractFromApi } from "@/Providers/FullText/ApiExtractor";
import { getScihubPdfUrl } from "@/Providers/PdfSource/SciHub";
import { getPdfUrl as getUnpaywallPdfUrl } from "@/Providers/PdfSource/Unpaywall";
import { getWileyTdmPdfUrl } from "@/Providers/PdfSource/WileyTdm";
import { extractDomain } from "@/Lib/DomainUtils";

// ── Factory types ──

export type SearchProviderFactory = (
  config: SearchProviderConfig,
  plan: QueryPlan,
  plain: string,
  limit: number,
  signal?: AbortSignal,
) => Promise<NormalizedPaper[]>;

export type DownloadProviderFactory = (
  url: string,
  savePath: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<void>;

export type OcrProviderFactory = (config: OcrProviderConfig, pdfPath: string) => Promise<ContentRegion[]>;

export type HtmlExtractorFactory = (input: HtmlExtractionInput) => Promise<FullTextResult>;

export type ApiExtractorFactory = (input: ApiExtractionInput) => Promise<FullTextResult>;

export type PdfSourceProviderFactory = (config: PdfSourceProviderConfig, doi: string) => Promise<string | null>;

// ── Registries ──

const searchRegistry = new Map<SearchProviderConfig["provider"], SearchProviderFactory>();
const downloadRegistry = new Map<DownloadProviderConfig["provider"], DownloadProviderFactory>();
const ocrRegistry = new Map<OcrProviderConfig["provider"], OcrProviderFactory>();
const pdfSourceRegistry = new Map<PdfSourceProviderConfig["provider"], PdfSourceProviderFactory>();

let htmlExtractor: HtmlExtractorFactory | null = null;
let apiExtractor: ApiExtractorFactory | null = null;

// ── Register functions ──

export function registerSearch(name: SearchProviderConfig["provider"], factory: SearchProviderFactory): void {
  searchRegistry.set(name, factory);
}

export function registerDownload(name: DownloadProviderConfig["provider"], factory: DownloadProviderFactory): void {
  downloadRegistry.set(name, factory);
}

export function registerOcr(name: OcrProviderConfig["provider"], factory: OcrProviderFactory): void {
  ocrRegistry.set(name, factory);
}

export function registerPdfSource(name: PdfSourceProviderConfig["provider"], factory: PdfSourceProviderFactory): void {
  pdfSourceRegistry.set(name, factory);
}

export function registerHtmlExtractor(factory: HtmlExtractorFactory): void {
  htmlExtractor = factory;
}

export function registerApiExtractor(factory: ApiExtractorFactory): void {
  apiExtractor = factory;
}

// ── Lookup functions (throw on missing) ──

export function getSearchProvider(name: SearchProviderConfig["provider"]): SearchProviderFactory {
  const factory = searchRegistry.get(name);
  if (factory == null) throw new Error(`[ProviderRegistry] Search provider not registered: ${name}`);
  return factory;
}

export function getDownloadProvider(name: DownloadProviderConfig["provider"]): DownloadProviderFactory {
  const factory = downloadRegistry.get(name);
  if (factory == null) throw new Error(`[ProviderRegistry] Download provider not registered: ${name}`);
  return factory;
}

export function getOcrProvider(name: OcrProviderConfig["provider"]): OcrProviderFactory {
  const factory = ocrRegistry.get(name);
  if (factory == null) throw new Error(`[ProviderRegistry] OCR provider not registered: ${name}`);
  return factory;
}

export function getPdfSourceProvider(name: PdfSourceProviderConfig["provider"]): PdfSourceProviderFactory {
  const factory = pdfSourceRegistry.get(name);
  if (factory == null) throw new Error(`[ProviderRegistry] PdfSource provider not registered: ${name}`);
  return factory;
}

export function getHtmlExtractor(): HtmlExtractorFactory {
  if (htmlExtractor == null) throw new Error("[ProviderRegistry] HTML extractor not registered");
  return htmlExtractor;
}

export function getApiExtractor(): ApiExtractorFactory {
  if (apiExtractor == null) throw new Error("[ProviderRegistry] API extractor not registered");
  return apiExtractor;
}

// ── Static registration ──

/**
 * Import all providers and register them. Call once at startup.
 * Replaces every `await import(...)` scattered across dispatch files.
 */
export function registerAllProviders(): void {
  registerSearchProviders();
  registerDownloadProviders();
  registerOcrProviders();
  registerFullTextExtractors();
  registerPdfSourceProviders();
}

// ── Search providers ──

function registerSearchProviders(): void {
  registerSearch("semantic_scholar", async (_config, _plan, plain, limit) => {
    const config = narrowSearch(_config, "semantic_scholar");
    return (await searchS2Bulk(plain, limit, config.apiKey)).map(normalizeS2Paper);
  });

  registerSearch("semantic_scholar_browser", async (_config, _plan, plain, limit) => {
    return (await searchS2Browser(plain, limit, _config.timeoutMs)).map(normalizeS2Paper);
  });

  registerSearch("crossref", async (_config, _plan, plain, limit) => {
    return (await searchCrossRef(plain, limit)).map((p) => {
      const landingPageUrl = `https://doi.org/${p.DOI}`;
      const raw = p as Record<string, unknown>;
      return {
        doi: p.DOI,
        title: p.title?.[0] ?? "Untitled",
        authors: (p.author ?? []).map((a) => `${a.given ?? ""} ${a.family ?? ""}`.trim()),
        year: p.published?.["date-parts"]?.[0]?.[0] ?? null,
        citationCount: p["is-referenced-by-count"],
        isRetracted: false,
        pdfUrl: p.link?.find((l) => l["content-type"] === "application/pdf")?.URL ?? null,
        landingPageUrl,
        publisherDomain: extractDomain(landingPageUrl),
        journal: p["container-title"]?.[0] ?? null,
        abstract: p.abstract ?? null,
        volume: typeof raw.volume === "string" ? raw.volume : null,
        issue: typeof raw.issue === "string" ? raw.issue : null,
        pages: typeof raw.page === "string" ? raw.page : null,
        paperType: typeof raw.type === "string" ? raw.type : null,
        language: typeof raw.language === "string" ? raw.language : null,
        publisher: typeof raw.publisher === "string" ? raw.publisher : null,
      };
    });
  });

  registerSearch("openalex", async (_config, _plan, plain, limit) => {
    return (await searchOpenAlex(plain, limit)).map((p) => {
      // OpenAlex returns DOI as full URL "https://doi.org/10.xxx" — strip to bare identifier
      const doi = p.doi?.replace(/^https?:\/\/doi\.org\//i, "") ?? null;
      const landingPageUrl = doi != null ? `https://doi.org/${doi}` : (p.open_access.oa_url ?? null);
      const raw = p as Record<string, unknown>;
      const ids = raw.ids as Record<string, string> | undefined;
      const pmidUrl = ids?.pmid as string | undefined; // "https://pubmed.ncbi.nlm.nih.gov/12345"
      const pmcidUrl = ids?.pmcid as string | undefined; // "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12345"
      return {
        doi,
        title: p.title,
        authors: p.authorships.map((a) => a.author.display_name),
        year: p.publication_year,
        citationCount: p.cited_by_count,
        isRetracted: p.is_retracted,
        pdfUrl: p.open_access.oa_url,
        landingPageUrl,
        publisherDomain: extractDomain(landingPageUrl),
        journal: p.primary_location?.source?.display_name ?? null,
        abstract: invertAbstract(p.abstract_inverted_index),
        pmid: pmidUrl?.match(/\/(\d+)$/)?.[1] ?? null,
        pmcid: pmcidUrl?.match(/(PMC\d+)/)?.[1] ?? null,
        isOpenAccess: p.open_access.is_oa,
        paperType: typeof raw.type === "string" ? raw.type : null,
        language: typeof raw.language === "string" ? raw.language : null,
        publisher:
          typeof (raw.primary_location as Record<string, unknown>)?.source === "object"
            ? ((((raw.primary_location as Record<string, unknown>).source as Record<string, unknown>)
                ?.publisher as string) ?? null)
            : null,
      };
    });
  });

  registerSearch("arxiv", async (_config, plan, plain, limit) => {
    return dualSearchHelper(
      () => searchArxiv(buildArxivQuery(plan), limit),
      () => searchArxiv(plain, limit),
      normalizeArxivEntry,
    );
  });

  registerSearch("arxiv_browser", async (_config, plan, plain, limit) => {
    return dualSearchHelper(
      () => searchArxivBrowser(buildArxivQuery(plan), limit, _config.timeoutMs),
      () => searchArxivBrowser(plain, limit, _config.timeoutMs),
      normalizeArxivEntry,
    );
  });

  registerSearch("pubmed", async (_config, plan, plain, limit) => {
    return dualSearchHelper(
      () => searchPubMed(buildEuropePmcQuery(plan), limit),
      () => searchPubMed(plain, limit),
      normalizeEuropePmcEntry,
    );
  });

  registerSearch("biorxiv", async (_config, plan, plain, limit) => {
    return dualSearchHelper(
      () => searchBioRxiv(buildEuropePmcQuery(plan), limit),
      () => searchBioRxiv(plain, limit),
      normalizeEuropePmcEntry,
    );
  });

  registerSearch("google_scholar", async (_config, plan, plain, limit) => {
    return dualSearchHelper(
      () => searchGoogleScholar(buildGoogleScholarQuery(plan), limit, _config.timeoutMs),
      () => searchGoogleScholar(plain, limit, _config.timeoutMs),
      normalizeGoogleScholarEntry,
    );
  });

  registerSearch("core", async (_config, _plan, plain, limit) => {
    const config = narrowSearch(_config, "core");
    return (await searchCore(plain, limit, config.apiKey)).map((p) => {
      const doi = p.doi;
      const landingPageUrl = doi != null ? `https://doi.org/${doi}` : null;
      return {
        doi,
        title: p.title,
        authors: p.authors.map((a) => a.name),
        year: p.yearPublished,
        citationCount: p.citationCount,
        isRetracted: false,
        pdfUrl: p.sourceFulltextUrls?.[0] ?? null,
        landingPageUrl,
        publisherDomain: extractDomain(landingPageUrl),
        journal: p.journals?.[0]?.title ?? null,
        abstract: p.abstract,
        isOpenAccess: true, // CORE only indexes OA content
      };
    });
  });
}

// ── Download providers ──

function registerDownloadProviders(): void {
  registerDownload("fetch", (url, savePath, timeoutMs, signal) => downloadWithFetch(url, savePath, timeoutMs, signal));
  registerDownload("browser", (url, savePath, timeoutMs, signal) =>
    downloadWithBrowser(url, savePath, timeoutMs, signal),
  );
}

// ── OCR providers ──

function registerOcrProviders(): void {
  registerOcr("paddleocr", (config, pdfPath) => {
    const narrow = narrowOcr(config, "paddleocr");
    return parsePdfWithPaddleOcr(narrow.serviceUrl, narrow.token, pdfPath);
  });

  registerOcr("mineru", (config, pdfPath) => {
    const narrow = narrowOcr(config, "mineru");
    return parsePdfWithMineru(pdfPath, narrow.token, narrow.modelVersion, narrow.apiUrl);
  });

  registerOcr("glm_ocr", (config, pdfPath) => {
    const narrow = narrowOcr(config, "glm_ocr");
    return parsePdfWithGlmOcr(narrow.apiKey, pdfPath, narrow.timeoutMs);
  });

  registerOcr("local_docling", (config, pdfPath) => {
    const narrow = narrowOcr(config, "local_docling");
    return extractWithLocalDocling(pdfPath, {
      confidenceThreshold: narrow.confidenceThreshold,
      enableTableRecognition: narrow.enableTableRecognition,
    });
  });
}

// ── Full-text extractors ──

function registerFullTextExtractors(): void {
  registerHtmlExtractor(extractFromHtml);
  registerApiExtractor(extractFromApi);
}

// ── PDF source providers ──

function registerPdfSourceProviders(): void {
  registerPdfSource("scihub", (config, doi) => {
    if (config.provider !== "scihub") throw new Error("Config mismatch");
    return getScihubPdfUrl(doi, config.mirror);
  });

  registerPdfSource("unpaywall", (config, doi) => {
    if (config.provider !== "unpaywall") throw new Error("Config mismatch");
    return getUnpaywallPdfUrl(doi, config.email);
  });

  registerPdfSource("wiley_tdm", (config, doi) => {
    if (config.provider !== "wiley_tdm") throw new Error("Config mismatch");
    return getWileyTdmPdfUrl(doi, config.token, config.timeoutMs);
  });
}

// ── Helpers ──

/** Dual search: structured query + plain keywords, merge results */
async function dualSearchHelper<T>(
  structured: () => Promise<T[]>,
  plain: () => Promise<T[]>,
  normalize: (item: T) => NormalizedPaper,
): Promise<NormalizedPaper[]> {
  const [r1, r2] = await Promise.allSettled([structured(), plain()]);
  const papers: NormalizedPaper[] = [];
  if (r1.status === "fulfilled") papers.push(...r1.value.map(normalize));
  else console.warn(`[Search] Structured query failed: ${r1.reason}`);
  if (r2.status === "fulfilled") papers.push(...r2.value.map(normalize));
  else console.warn(`[Search] Plain query failed: ${r2.reason}`);
  return papers;
}

/** Narrow discriminated union for search providers that have apiKey */
function narrowSearch<P extends SearchProviderConfig["provider"]>(
  config: SearchProviderConfig,
  provider: P,
): Extract<SearchProviderConfig, { provider: P }> {
  if (config.provider !== provider) throw new Error(`Expected ${provider}, got ${config.provider}`);
  return config as Extract<SearchProviderConfig, { provider: P }>;
}

/** Narrow discriminated union for OCR providers */
function narrowOcr<P extends OcrProviderConfig["provider"]>(
  config: OcrProviderConfig,
  provider: P,
): Extract<OcrProviderConfig, { provider: P }> {
  if (config.provider !== provider) throw new Error(`Expected ${provider}, got ${config.provider}`);
  return config as Extract<OcrProviderConfig, { provider: P }>;
}
