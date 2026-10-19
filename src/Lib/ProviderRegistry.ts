import { downloadUsingBrowser } from "@/Services/BrowserConnector/Bridge";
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
import type { DatabaseSource, DatabaseSearch, DatabaseRead, DatabasePage, DatabaseRecord } from "@/Types/Database";
import { searchJrct, readJrct } from "@/Providers/Domain/Jrct";
import { searchPmda, readPmda } from "@/Providers/Domain/Pmda";
import { searchUniprot, readUniprot, searchHpa, readHpa } from "@/Providers/Domain/ProteinDatabases";
import { searchPubchem, readPubchem, searchChembl, readChembl } from "@/Providers/Domain/ChemistryDatabases";
import { searchReactome, readReactome } from "@/Providers/Domain/Reactome";
import { searchGeo, readGeo } from "@/Providers/Domain/Geo";
import { searchOpenTargets, readOpenTargets } from "@/Providers/Domain/OpenTargets";
import { searchCtis, readCtis } from "@/Providers/Domain/Ctis";
import { searchEuTrials, readEuTrial } from "@/Providers/Domain/EuClinicalTrials";
import { searchDrugsFda, readDrugsFda } from "@/Providers/Domain/DrugsFda";
import { searchEmaMedicines, readEmaMedicines } from "@/Providers/Domain/EmaMedicines";
import { searchUnionRegister, readUnionRegister } from "@/Providers/Domain/UnionRegister";
import type { FullTextResult, HtmlExtractionInput, ApiExtractionInput } from "@/Providers/FullText/types";

// Provider imports — each exports an `adapter` implementing SearchAdapter / OcrAdapter
import { adapter as s2 } from "@/Providers/Search/SemanticScholar";
import { adapter as s2Internal } from "@/Providers/Search/SemanticScholarInternal";
import { adapter as s2Browser } from "@/Providers/Search/SemanticScholarBrowser";
import { adapter as crossref } from "@/Providers/Search/CrossRef";
import { adapter as openalex } from "@/Providers/Search/OpenAlex";
import { adapter as arxiv } from "@/Providers/Search/ArXiv";
import { adapter as arxivBrowser } from "@/Providers/Search/ArXivBrowser";
import { adapter as pubmed } from "@/Providers/Search/PubMed";
import { adapter as biorxiv } from "@/Providers/Search/BioRxiv";
import { adapter as googleScholar } from "@/Providers/Search/GoogleScholar";
import { adapter as core } from "@/Providers/Search/Core";
import { adapter as fetchDownload } from "@/Providers/Download/FetchDownload";
import { adapter as browserDownload } from "@/Providers/Download/BrowserDownload";
import { adapter as paddleOcr } from "@/Providers/OCR/PaddleOCR";
import { adapter as mineru } from "@/Providers/OCR/MinerU";
import { adapter as glmOcr } from "@/Providers/OCR/GlmOcr";
import { adapter as localDocling } from "@/Providers/OCR/LocalExtractor";
import { extractFromHtml } from "@/Providers/FullText/HtmlExtractor";
import { extractFromApi } from "@/Providers/FullText/ApiExtractor";
import { adapter as scihub } from "@/Providers/PdfSource/SciHub";
import { adapter as unpaywall } from "@/Providers/PdfSource/Unpaywall";
import { adapter as wileyTdm } from "@/Providers/PdfSource/WileyTdm";
import { adapter as oaDirect } from "@/Providers/PdfSource/OaDirect";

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
) => Promise<{ httpStatus?: number; bodySize?: number } | void>;

import type { OcrParseOptions } from "@/Providers/OCR/types";
export type OcrProviderFactory = (
  config: OcrProviderConfig,
  pdfPath: string,
  options?: OcrParseOptions,
) => Promise<ContentRegion[]>;

export type HtmlExtractorFactory = (input: HtmlExtractionInput) => Promise<FullTextResult>;

export type ApiExtractorFactory = (input: ApiExtractionInput) => Promise<FullTextResult>;

export type PdfSourceProviderFactory = (
  config: PdfSourceProviderConfig,
  doi: string,
  signal?: AbortSignal,
) => Promise<string | null>;

// ── Registries ──

const searchRegistry = new Map<SearchProviderConfig["provider"], SearchProviderFactory>();
const downloadRegistry = new Map<DownloadProviderConfig["provider"], DownloadProviderFactory>();
const ocrRegistry = new Map<OcrProviderConfig["provider"], OcrProviderFactory>();
const pdfSourceRegistry = new Map<PdfSourceProviderConfig["provider"], PdfSourceProviderFactory>();

type DatabaseAdapter = {
  search: (params: DatabaseSearch, signal?: AbortSignal) => Promise<DatabasePage>;
  read: (params: DatabaseRead, signal?: AbortSignal) => Promise<DatabaseRecord>;
};
// Static registration is also available to CLI/isolated readers without daemon startup.
const databaseRegistry: Record<DatabaseSource, DatabaseAdapter> = {
  jrct: { search: searchJrct, read: (p, s) => readJrct(p.id, s) },
  pmda: { search: searchPmda, read: (p, s) => readPmda(p.id, s) },
  uniprot: { search: searchUniprot, read: (p, s) => readUniprot(p.id, s) },
  hpa: { search: searchHpa, read: (p, s) => readHpa(p.id, s) },
  pubchem: { search: searchPubchem, read: (p, s) => readPubchem(p.id, s) },
  chembl: { search: searchChembl, read: (p, s) => readChembl(p.id, s) },
  reactome: { search: searchReactome, read: (p, s) => readReactome(p.id, s) },
  geo: { search: searchGeo, read: (p, s) => readGeo(p.id, s) },
  opentargets: { search: searchOpenTargets, read: (p, s) => readOpenTargets(p.id, s, p.dataCursor) },
  ctis: { search: searchCtis, read: (p, s) => readCtis(p.id, s) },
  euctr: { search: searchEuTrials, read: (p, s) => readEuTrial(p.id, s) },
  drugsfda: { search: searchDrugsFda, read: (p, s) => readDrugsFda(p.id, s) },
  ema: { search: searchEmaMedicines, read: (p, s) => readEmaMedicines(p.id, s) },
  eu_union: { search: searchUnionRegister, read: (p, s) => readUnionRegister(p.id, s) },
};
export function getDatabaseProvider(source: DatabaseSource): DatabaseAdapter {
  return databaseRegistry[source];
}

let htmlExtractor: HtmlExtractorFactory | null = null;
let apiExtractor: ApiExtractorFactory | null = null;

// ── Register functions ──
// Type-safe registration: generic param ensures adapter's config type matches the provider name.
// The `as` cast at the boundary is safe — registry only calls with matching config.provider.

import type { SearchAdapter } from "@/Providers/Search/types";
import type { OcrAdapter } from "@/Providers/OCR/types";
import type { PdfSourceAdapter } from "@/Providers/PdfSource/types";
import { listKnownPublishers } from "@/Lib/DoiPrefix";
import { validateProviderScope } from "@/Lib/ProviderScope";

function registerSearch<P extends SearchProviderConfig["provider"]>(name: P, adapter: SearchAdapter<P>): void {
  searchRegistry.set(name, adapter.search as SearchProviderFactory);
}

export function registerDownload(name: DownloadProviderConfig["provider"], factory: DownloadProviderFactory): void {
  downloadRegistry.set(name, factory);
}

function registerOcr<P extends OcrProviderConfig["provider"]>(name: P, adapter: OcrAdapter<P>): void {
  ocrRegistry.set(name, adapter.parse as OcrProviderFactory);
}

function registerPdfSource<P extends PdfSourceProviderConfig["provider"]>(name: P, adapter: PdfSourceAdapter<P>): void {
  pdfSourceRegistry.set(name, adapter.resolve as PdfSourceProviderFactory);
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
  // Validate scope vs registry: every scope-referenced publisher must exist
  // in the prefix table, and every dispatch-relevant provider (download / pdf
  // source / fulltext API) must declare a scope. Search/OCR are excluded —
  // they don't dispatch by DOI publisher.
  const dispatchProviders = new Set<string>([
    ...downloadRegistry.keys(),
    ...pdfSourceRegistry.keys(),
    "elsevier_api",
    "springer_api",
    "html_scraper",
  ]);
  validateProviderScope(listKnownPublishers(), dispatchProviders);
}

// ── Search providers ──

function registerSearchProviders(): void {
  registerSearch("semantic_scholar", s2);
  registerSearch("semantic_scholar_internal", s2Internal);
  registerSearch("semantic_scholar_browser", s2Browser);
  registerSearch("crossref", crossref);
  registerSearch("openalex", openalex);
  registerSearch("arxiv", arxiv);
  registerSearch("arxiv_browser", arxivBrowser);
  registerSearch("pubmed", pubmed);
  registerSearch("biorxiv", biorxiv);
  registerSearch("google_scholar", googleScholar);
  registerSearch("core", core);
}

// ── Download providers ──

function registerDownloadProviders(): void {
  registerDownload("browser_extension", async (url, path, timeout, signal) => {
    await downloadUsingBrowser({ articleUrl: url, pdfUrl: url }, path, timeout, signal);
  });
  registerDownload("fetch", fetchDownload.download);
  registerDownload("browser", browserDownload.download);
}

// ── OCR providers ──

function registerOcrProviders(): void {
  registerOcr("paddleocr", paddleOcr);
  registerOcr("mineru", mineru);
  registerOcr("glm_ocr", glmOcr);
  registerOcr("local_docling", localDocling);
}

// ── Full-text extractors ──

function registerFullTextExtractors(): void {
  registerHtmlExtractor(extractFromHtml);
  registerApiExtractor(extractFromApi);
}

// ── PDF source providers ──

function registerPdfSourceProviders(): void {
  registerPdfSource("scihub", scihub);
  registerPdfSource("unpaywall", unpaywall);
  registerPdfSource("wiley_tdm", wileyTdm);
  registerPdfSource("oa_direct", oaDirect);
}
