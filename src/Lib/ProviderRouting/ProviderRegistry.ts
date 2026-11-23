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
  ReferenceProviderConfig,
} from "@/Types/ProviderSettings";
import type { ReferenceAdapter } from "@/Providers/References/Types";
import type { SearchPlanOptions } from "@/Providers/Search/Types";
import type { NormalizedPaper, ContentRegion } from "@/Types/Retrieval";
import type { QueryPlan } from "@/Types/Query";
import type {
  DatabaseSource,
  DatabaseSearch,
  DatabaseRead,
  DatabasePage,
  DatabaseRecord,
  DatabaseExample,
} from "@/Types/Database";
import { databaseSourceSchema } from "@/Types/Database";
import { searchJrct, readJrct, jrctGuide, jrctExamples } from "@/Providers/Domain/Jrct";
import { searchPmda, readPmda, pmdaGuide, pmdaExamples } from "@/Providers/Domain/Pmda";
import {
  searchUniprot,
  readUniprot,
  uniprotGuide,
  uniprotExamples,
  searchHpa,
  readHpa,
  hpaGuide,
  hpaExamples,
} from "@/Providers/Domain/ProteinDatabases";
import {
  searchPubchem,
  readPubchem,
  pubchemGuide,
  pubchemExamples,
  searchChembl,
  readChembl,
  chemblGuide,
  chemblExamples,
} from "@/Providers/Domain/ChemistryDatabases";
import { searchReactome, readReactome, reactomeGuide, reactomeExamples } from "@/Providers/Domain/Reactome";
import { searchGeo, readGeo, geoGuide, geoExamples } from "@/Providers/Domain/Geo";
import {
  searchOpenTargets,
  readOpenTargets,
  openTargetsGuide,
  openTargetsExamples,
} from "@/Providers/Domain/OpenTargets";
import { searchCtis, readCtis, ctisGuide, ctisExamples } from "@/Providers/Domain/Ctis";
import { searchEuTrials, readEuTrial, euctrGuide, euctrExamples } from "@/Providers/Domain/EuClinicalTrials";
import { searchDrugsFda, readDrugsFda, drugsFdaGuide, drugsFdaExamples } from "@/Providers/Domain/DrugsFda";
import { searchEmaMedicines, readEmaMedicines, emaGuide, emaExamples } from "@/Providers/Domain/EmaMedicines";
import {
  searchUnionRegister,
  readUnionRegister,
  unionRegisterGuide,
  unionRegisterExamples,
} from "@/Providers/Domain/UnionRegister";
import type { FullTextResult, ApiExtractionInput } from "@/Providers/FullText/Types";

// Provider imports — each exports an `adapter` implementing SearchAdapter / OcrAdapter
import { adapter as s2, referenceAdapter as s2References } from "@/Providers/Search/SemanticScholar";
import { adapter as s2Internal } from "@/Providers/Search/SemanticScholarInternal";
import { referenceAdapter as s2WebReferences } from "@/Providers/Search/SemanticScholarWebReferences";
import { adapter as crossref, referenceAdapter as crossrefReferences } from "@/Providers/Search/CrossRef";
import { adapter as openalex, referenceAdapter as openalexReferences } from "@/Providers/Search/OpenAlex";
import { adapter as arxiv } from "@/Providers/Search/ArXiv";
import { adapter as pubmed } from "@/Providers/Search/PubMed";
import { adapter as biorxiv } from "@/Providers/Search/BioRxiv";
import { adapter as core } from "@/Providers/Search/Core";
import { adapter as fetchDownload } from "@/Providers/Download/FetchDownload";
import { adapter as paddleOcr } from "@/Providers/OCR/PaddleOCR";
import { adapter as mineru } from "@/Providers/OCR/MinerU";
import { adapter as glmOcr } from "@/Providers/OCR/GlmOcr";
import { adapter as localDocling, extractPdfLocally } from "@/Providers/OCR/LocalExtractorThread";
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

export type SearchPlanFactory = (
  config: SearchProviderConfig,
  plan: QueryPlan,
  limit: number,
  options: SearchPlanOptions,
  signal?: AbortSignal,
) => Promise<NormalizedPaper[]>;

export type DownloadProviderFactory = (
  url: string,
  savePath: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<{ httpStatus?: number; bodySize?: number } | void>;

import type { OcrParseOptions } from "@/Providers/OCR/Types";
export type OcrProviderFactory = (
  config: OcrProviderConfig,
  pdfPath: string,
  options?: OcrParseOptions,
) => Promise<ContentRegion[]>;

export type ApiExtractorFactory = (input: ApiExtractionInput) => Promise<FullTextResult>;

export type PdfSourceProviderFactory = (
  config: PdfSourceProviderConfig,
  doi: string,
  signal?: AbortSignal,
) => Promise<string[]>;

// ── Registries ──

/**
 * A search provider, its query built from the plan alone if it has one (sent once per search), and
 * whether one search's rewrites may reach it side by side.
 */
export type SearchProviderEntry = {
  search: SearchProviderFactory;
  searchPlan: SearchPlanFactory | null;
  parallelRewrites: boolean;
};

const searchRegistry = new Map<SearchProviderConfig["provider"], SearchProviderEntry>();
const downloadRegistry = new Map<DownloadProviderConfig["provider"], DownloadProviderFactory>();
const ocrRegistry = new Map<
  OcrProviderConfig["provider"],
  { parse: OcrProviderFactory; prewarm: (() => void) | null }
>();
const pdfSourceRegistry = new Map<PdfSourceProviderConfig["provider"], PdfSourceProviderFactory>();
const referenceRegistry = new Map<ReferenceProviderConfig["provider"], ReferenceAdapter>();

type DatabaseAdapter = {
  search: (params: DatabaseSearch, signal?: AbortSignal) => Promise<DatabasePage>;
  read: (params: DatabaseRead, signal?: AbortSignal) => Promise<DatabaseRecord>;
  /** The source's own paragraph of the database guide. */
  guide: string;
  /** Live samples for the smoke check (scripts/domain-smoke.ts). */
  examples: readonly DatabaseExample[];
  /** Raw leaf values its formatter writes implicitly instead of copying (UniProt's default EXACT). */
  impliedValues?: readonly string[];
};
// Static registration is also available to CLI/isolated readers without daemon startup. Entry order
// is the order of the per-source paragraphs in the database guide.
const databaseRegistry: Record<DatabaseSource, DatabaseAdapter> = {
  jrct: { search: searchJrct, read: (p, s) => readJrct(p.id, s), guide: jrctGuide, examples: jrctExamples },
  ctis: { search: searchCtis, read: (p, s) => readCtis(p.id, s), guide: ctisGuide, examples: ctisExamples },
  euctr: { search: searchEuTrials, read: (p, s) => readEuTrial(p.id, s), guide: euctrGuide, examples: euctrExamples },
  drugsfda: {
    search: searchDrugsFda,
    read: (p, s) => readDrugsFda(p.id, s),
    guide: drugsFdaGuide,
    examples: drugsFdaExamples,
  },
  ema: {
    search: searchEmaMedicines,
    read: (p, s) => readEmaMedicines(p.id, s),
    guide: emaGuide,
    examples: emaExamples,
  },
  eu_union: {
    search: searchUnionRegister,
    read: (p, s) => readUnionRegister(p.id, s),
    guide: unionRegisterGuide,
    examples: unionRegisterExamples,
  },
  uniprot: {
    search: searchUniprot,
    read: (p, s) => readUniprot(p.id, s),
    guide: uniprotGuide,
    examples: uniprotExamples,
    impliedValues: ["EXACT"],
  },
  hpa: { search: searchHpa, read: (p, s) => readHpa(p.id, s), guide: hpaGuide, examples: hpaExamples },
  pubchem: {
    search: searchPubchem,
    read: (p, s) => readPubchem(p.id, s),
    guide: pubchemGuide,
    examples: pubchemExamples,
  },
  chembl: { search: searchChembl, read: (p, s) => readChembl(p.id, s), guide: chemblGuide, examples: chemblExamples },
  reactome: {
    search: searchReactome,
    read: (p, s) => readReactome(p.id, s),
    guide: reactomeGuide,
    examples: reactomeExamples,
  },
  geo: { search: searchGeo, read: (p, s) => readGeo(p.id, s), guide: geoGuide, examples: geoExamples },
  opentargets: {
    search: searchOpenTargets,
    read: (p, s) => readOpenTargets(p.id, s, p.dataCursor),
    guide: openTargetsGuide,
    examples: openTargetsExamples,
  },
  pmda: {
    search: searchPmda,
    read: (p, s) =>
      readPmda(
        p.id,
        (path, signal) => extractPdfLocally(path, { skipImages: true, enableTableRecognition: false, signal }),
        s,
      ),
    guide: pmdaGuide,
    examples: pmdaExamples,
  },
};
export function getDatabaseProvider(source: DatabaseSource): DatabaseAdapter {
  return databaseRegistry[source];
}
/** Every registered database, in guide order. */
export function listDatabaseProviders(): Array<DatabaseAdapter & { source: DatabaseSource }> {
  return databaseSourceSchema.options
    .map((source) => ({ ...databaseRegistry[source], source }))
    .sort((a, b) => guideOrder.indexOf(a.source) - guideOrder.indexOf(b.source));
}
const guideOrder = Object.keys(databaseRegistry);

let apiExtractor: ApiExtractorFactory | null = null;

// ── Register functions ──
// Type-safe registration: generic param ensures adapter's config type matches the provider name.
// The `as` cast at the boundary is safe — registry only calls with matching config.provider.

import type { SearchAdapter } from "@/Providers/Search/Types";
import type { OcrAdapter } from "@/Providers/OCR/Types";
import type { PdfSourceAdapter } from "@/Providers/PdfSource/Types";
import { listKnownPublishers } from "@/Lib/Paper/DoiPrefix";
import { validateProviderScope } from "@/Lib/ProviderRouting/ProviderScope";

function registerSearch<P extends SearchProviderConfig["provider"]>(name: P, adapter: SearchAdapter<P>): void {
  searchRegistry.set(name, {
    search: adapter.search as SearchProviderFactory,
    searchPlan: adapter.searchPlan != null ? (adapter.searchPlan as SearchPlanFactory) : null,
    parallelRewrites: adapter.parallelRewrites === true,
  });
}

export function registerDownload(name: DownloadProviderConfig["provider"], factory: DownloadProviderFactory): void {
  downloadRegistry.set(name, factory);
}

function registerOcr<P extends OcrProviderConfig["provider"]>(name: P, adapter: OcrAdapter<P>): void {
  ocrRegistry.set(name, { parse: adapter.parse as OcrProviderFactory, prewarm: adapter.prewarm ?? null });
}

function registerPdfSource<P extends PdfSourceProviderConfig["provider"]>(name: P, adapter: PdfSourceAdapter<P>): void {
  pdfSourceRegistry.set(name, adapter.resolve as PdfSourceProviderFactory);
}

export function registerApiExtractor(factory: ApiExtractorFactory): void {
  apiExtractor = factory;
}

// ── Lookup functions (throw on missing) ──

export function getSearchProvider(name: SearchProviderConfig["provider"]): SearchProviderEntry {
  const entry = searchRegistry.get(name);
  if (entry == null) throw new Error(`[ProviderRegistry] Search provider not registered: ${name}`);
  return entry;
}

export function getDownloadProvider(name: DownloadProviderConfig["provider"]): DownloadProviderFactory {
  const factory = downloadRegistry.get(name);
  if (factory == null) throw new Error(`[ProviderRegistry] Download provider not registered: ${name}`);
  return factory;
}

export function getOcrProvider(name: OcrProviderConfig["provider"]): OcrProviderFactory {
  const entry = ocrRegistry.get(name);
  if (entry == null) throw new Error(`[ProviderRegistry] OCR provider not registered: ${name}`);
  return entry.parse;
}

/** The provider's background warm-up, or null when it has nothing to load ahead (a remote service). */
export function getOcrPrewarm(name: OcrProviderConfig["provider"]): (() => void) | null {
  const entry = ocrRegistry.get(name);
  if (entry == null) throw new Error(`[ProviderRegistry] OCR provider not registered: ${name}`);
  return entry.prewarm;
}

export function getPdfSourceProvider(name: PdfSourceProviderConfig["provider"]): PdfSourceProviderFactory {
  const factory = pdfSourceRegistry.get(name);
  if (factory == null) throw new Error(`[ProviderRegistry] PdfSource provider not registered: ${name}`);
  return factory;
}

export function getReferenceProvider(name: ReferenceProviderConfig["provider"]): ReferenceAdapter {
  const adapter = referenceRegistry.get(name);
  if (adapter == null) throw new Error(`[ProviderRegistry] Reference provider not registered: ${name}`);
  return adapter;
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
  referenceRegistry.set("openalex", openalexReferences);
  referenceRegistry.set("semantic_scholar", s2References);
  referenceRegistry.set("semantic_scholar_internal", s2WebReferences);
  referenceRegistry.set("crossref", crossrefReferences);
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
  registerSearch("crossref", crossref);
  registerSearch("openalex", openalex);
  registerSearch("arxiv", arxiv);
  registerSearch("pubmed", pubmed);
  registerSearch("biorxiv", biorxiv);
  registerSearch("core", core);
}

// ── Download providers ──

function registerDownloadProviders(): void {
  // browser_extension is not a registry provider: DownloadStep calls the browser connector
  // itself as the last acquisition fallback, after these downloaders are exhausted.
  registerDownload("fetch", fetchDownload.download);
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
  registerApiExtractor(extractFromApi);
}

// ── PDF source providers ──

function registerPdfSourceProviders(): void {
  registerPdfSource("scihub", scihub);
  registerPdfSource("unpaywall", unpaywall);
  registerPdfSource("wiley_tdm", wileyTdm);
  registerPdfSource("oa_direct", oaDirect);
}
