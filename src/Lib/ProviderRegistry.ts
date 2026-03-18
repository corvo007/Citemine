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
import type { ArxivEntry } from "@/Providers/Search/ArXiv";
import type { EuropePmcResult } from "@/Providers/Search/PubMed";
import type { GoogleScholarResult } from "@/Providers/Search/GoogleScholar";

// Provider imports (static — replaces all dynamic imports)
import { searchS2Bulk, type S2Paper } from "@/Providers/Search/SemanticScholar";
import { searchS2Browser } from "@/Providers/Search/SemanticScholarBrowser";
import { searchCrossRef } from "@/Providers/Search/CrossRef";
import { searchOpenAlex, invertAbstract } from "@/Providers/Search/OpenAlex";
import { searchArxiv } from "@/Providers/Search/ArXiv";
import { searchArxivBrowser } from "@/Providers/Search/ArXivBrowser";
import { searchPubMed } from "@/Providers/Search/PubMed";
import { searchBioRxiv } from "@/Providers/Search/BioRxiv";
import { searchGoogleScholar } from "@/Providers/Search/GoogleScholar";
import { searchCore } from "@/Providers/Search/Core";
import { buildArxivQuery, buildEuropePmcQuery, buildGoogleScholarQuery } from "@/Services/Online/QueryBuilder";
import { downloadWithFetch } from "@/Providers/Download/FetchDownload";
import { downloadWithBrowser } from "@/Providers/Download/BrowserDownload";
import { parsePdfWithPaddleOcr } from "@/Providers/OCR/PaddleOCR";
import { parsePdfWithMineru } from "@/Providers/OCR/Mineru";
import { parsePdfWithGlmOcr } from "@/Providers/OCR/GlmOcr";
import { extractFromHtml } from "@/Providers/FullText/HtmlExtractor";
import { extractFromApi } from "@/Providers/FullText/ApiExtractor";
import { getScihubPdfUrl } from "@/Providers/PdfSource/SciHub";
import { getPdfUrl as getUnpaywallPdfUrl } from "@/Providers/PdfSource/Unpaywall";
import { getWileyTdmPdfUrl } from "@/Providers/PdfSource/WileyTdm";

// ── Factory types ──

export type SearchProviderFactory = (
  config: SearchProviderConfig,
  plan: QueryPlan,
  plain: string,
  limit: number,
) => Promise<NormalizedPaper[]>;

export type DownloadProviderFactory = (url: string, savePath: string, timeoutMs: number) => Promise<void>;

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
      };
    });
  });

  registerSearch("openalex", async (_config, _plan, plain, limit) => {
    return (await searchOpenAlex(plain, limit)).map((p) => {
      const landingPageUrl = p.doi != null ? `https://doi.org/${p.doi}` : (p.open_access.oa_url ?? null);
      return {
        doi: p.doi,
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
      };
    });
  });
}

// ── Download providers ──

function registerDownloadProviders(): void {
  registerDownload("fetch", (url, savePath, timeoutMs) => downloadWithFetch(url, savePath, timeoutMs));
  registerDownload("browser", (url, savePath, timeoutMs) => downloadWithBrowser(url, savePath, timeoutMs));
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

/** Extract hostname without www prefix from a URL */
function extractDomain(url: string | null): string | null {
  if (url == null) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Parse year from various date formats */
function parseYear(dateStr: string | undefined | null): number | null {
  if (dateStr == null || dateStr.length === 0) return null;
  if (/^\d{4}[-/]/.test(dateStr)) {
    const y = parseInt(dateStr.substring(0, 4), 10);
    return y >= 1900 && y <= 2100 ? y : null;
  }
  const match = dateStr.match(/\b((?:19|20)\d{2})\b/);
  if (match?.[1] != null) return parseInt(match[1], 10);
  return null;
}

// ── Normalizers (private copies, used by factory wrappers) ──

function normalizeS2Paper(p: S2Paper): NormalizedPaper {
  const doi = p.externalIds?.DOI ?? null;
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : null;
  return {
    doi,
    title: p.title,
    authors: p.authors.map((a) => a.name),
    year: p.year,
    citationCount: p.citationCount,
    isRetracted: p.isRetracted,
    pdfUrl: p.openAccessPdf?.url ?? null,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: p.journal?.name ?? null,
    abstract: p.abstract,
    s2Id: p.paperId,
  };
}

function normalizeArxivEntry(p: ArxivEntry): NormalizedPaper {
  const doi = p.doi ?? null;
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : (p.pdfUrl?.replace("/pdf/", "/abs/") ?? null);
  return {
    doi,
    title: p.title ?? "Untitled",
    authors: p.authors ?? [],
    year: parseYear(p.published),
    citationCount: null,
    isRetracted: false,
    pdfUrl: p.pdfUrl ?? null,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: p.journalRef ?? null,
    abstract: p.summary ?? null,
  };
}

function normalizeEuropePmcEntry(p: EuropePmcResult): NormalizedPaper {
  const pdfEntry = p.fullTextUrlList?.fullTextUrl.find((u) => u.documentStyle === "pdf");
  const doi = p.doi ?? null;
  const htmlEntry = p.fullTextUrlList?.fullTextUrl.find((u) => u.documentStyle === "html" || u.documentStyle === "doi");
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : (htmlEntry?.url ?? null);
  return {
    doi,
    title: p.title ?? "Untitled",
    authors: p.authorString != null ? p.authorString.split(/,\s*/).filter(Boolean) : [],
    year: p.pubYear != null && p.pubYear.length > 0 ? parseInt(p.pubYear, 10) : null,
    citationCount: p.citedByCount ?? null,
    isRetracted: false,
    pdfUrl: pdfEntry?.url ?? null,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: p.journalTitle ?? null,
    abstract: p.abstractText ?? null,
  };
}

function normalizeGoogleScholarEntry(p: GoogleScholarResult): NormalizedPaper {
  const landingPageUrl = p.url ?? null;
  return {
    doi: null,
    title: p.title ?? "Untitled",
    authors: p.authors != null ? p.authors.split(/,\s*/).filter(Boolean) : [],
    year: p.year ?? null,
    citationCount: p.citationCount ?? null,
    isRetracted: false,
    pdfUrl: p.pdfUrl ?? null,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: p.journal ?? null,
    abstract: p.snippet ?? null,
  };
}
