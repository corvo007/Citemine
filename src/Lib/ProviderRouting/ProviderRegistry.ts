/**
 * Typed provider registry — central routing table for all 7 data & extraction provider categories:
 * Search, References, PdfSource, Download, FullText, OCR, and Domain databases.
 *
 * Uses an immutable Copy-on-Write `RegistrySnapshot` swapped atomically via a single pointer so
 * zero-restart runtime plugin reloads never expose a half-empty registry to concurrent searches or DR runs.
 */

import {
  BUILTIN_DOWNLOAD_SCHEMAS,
  BUILTIN_FULLTEXT_SCHEMAS,
  BUILTIN_OCR_SCHEMAS,
  BUILTIN_PDF_SOURCE_SCHEMAS,
  BUILTIN_REFERENCE_PROVIDERS,
  BUILTIN_SEARCH_SCHEMAS,
  getDynamicProviderSchemas,
  getLiveReferenceProviders,
  getSchemaRegistryVersion,
  type DownloadProviderConfig,
  type FullTextProviderConfig,
  type OcrProviderConfig,
  type PdfSourceProviderConfig,
  type ReferenceProviderConfig,
  type SearchProviderConfig,
} from "@/Types/ProviderSettings";
import {
  BUILTIN_DATABASE_SOURCES,
  builtinDatabaseSourceSchema,
  listDatabaseSourceInfos,
  type BuiltinDatabaseSource,
  type DatabaseExample,
  type DatabasePage,
  type DatabaseRead,
  type DatabaseRecord,
  type DatabaseSearch,
  type DatabaseSource,
} from "@/Types/Database";
import { providerCatalogSchema, type ProviderCatalog } from "@/Types/ProviderCatalog";
import { extractProviderUiDescriptor, literalDiscriminator } from "@/Lib/ProviderRouting/ProviderFields";
import type { ReferenceAdapter } from "@/Providers/References/Types";
import type { SearchAdapter, SearchPlanOptions } from "@/Providers/Search/Types";
import type { OcrAdapter, OcrParseOptions } from "@/Providers/OCR/Types";
import type { PdfSourceAdapter } from "@/Providers/PdfSource/Types";
import type { FullTextAdapter, FullTextStrategyRule } from "@/Providers/FullText/Types";
import type { NormalizedPaper, ContentRegion } from "@/Types/Retrieval";
import type { QueryPlan } from "@/Types/Query";
import { listKnownPublishers } from "@/Lib/Paper/DoiPrefix";
import { validateProviderScope } from "@/Lib/ProviderRouting/ProviderScope";

// Built-in Domain database adapters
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

// Built-in Literature / Acquisition / Extraction adapters
import { adapter as s2, referenceAdapter as s2References } from "@/Providers/Search/SemanticScholar";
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
import { elsevierFullTextAdapter, springerFullTextAdapter } from "@/Providers/FullText/ApiExtractor";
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

export type SearchTitleLookupFactory = (
  config: SearchProviderConfig,
  titles: string[],
  signal?: AbortSignal,
) => Promise<PromiseSettledResult<NormalizedPaper[]>[]>;

export type DownloadProviderFactory = (
  config: DownloadProviderConfig,
  url: string,
  savePath: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<{ httpStatus?: number; bodySize?: number } | void>;

export type OcrProviderFactory = (
  config: OcrProviderConfig,
  pdfPath: string,
  options?: OcrParseOptions,
) => Promise<ContentRegion[]>;

export type PdfSourceProviderFactory = (
  config: PdfSourceProviderConfig,
  doi: string,
  signal?: AbortSignal,
) => Promise<string[]>;

export type SearchProviderEntry = {
  search: SearchProviderFactory;
  searchPlan: SearchPlanFactory | null;
  lookupTitles: SearchTitleLookupFactory | null;
  parallelRewrites: boolean;
};

export type OcrProviderEntry = {
  parse: OcrProviderFactory;
  prewarm: (() => void) | null;
};

export type DatabaseAdapter = {
  search: (params: DatabaseSearch, signal?: AbortSignal) => Promise<DatabasePage>;
  read: (params: DatabaseRead, signal?: AbortSignal) => Promise<DatabaseRecord>;
  /** The source's own paragraph of the database guide. */
  guide: string;
  /** Live samples for the smoke check (scripts/domain-smoke.ts). */
  examples: readonly DatabaseExample[];
  /** Raw leaf values its formatter writes implicitly instead of copying (UniProt's default EXACT). */
  impliedValues?: readonly string[];
  /** False when a schema-backed plugin database is disabled or missing required credentials in Settings. */
  isUsable?: () => boolean;
};

export interface PluginProviderRegistrations {
  search: ReadonlyMap<string, SearchProviderEntry>;
  download: ReadonlyMap<string, DownloadProviderFactory>;
  ocr: ReadonlyMap<string, OcrProviderEntry>;
  pdfSource: ReadonlyMap<string, PdfSourceProviderFactory>;
  reference: ReadonlyMap<string, ReferenceAdapter>;
  fullText: ReadonlyMap<string, FullTextAdapter>;
  database: ReadonlyMap<string, DatabaseAdapter>;
  searchPluginOwners?: ReadonlyMap<string, string>;
  referencePluginOwners?: ReadonlyMap<string, string>;
}

interface RegistrySnapshot {
  readonly search: ReadonlyMap<string, SearchProviderEntry>;
  readonly download: ReadonlyMap<string, DownloadProviderFactory>;
  readonly ocr: ReadonlyMap<string, OcrProviderEntry>;
  readonly pdfSource: ReadonlyMap<string, PdfSourceProviderFactory>;
  readonly reference: ReadonlyMap<string, ReferenceAdapter>;
  readonly fullText: ReadonlyMap<string, FullTextAdapter>;
  readonly database: ReadonlyMap<string, DatabaseAdapter>;
  readonly fullTextRules: ReadonlyArray<{ providerType: string; rule: FullTextStrategyRule }>;
  readonly searchPluginOwners: ReadonlyMap<string, string>;
  readonly referencePluginOwners: ReadonlyMap<string, string>;
}

// ── Static built-in base registries (available even in CLI/scripts without daemon startup) ──

const builtinDatabaseEntries: ReadonlyArray<[BuiltinDatabaseSource, DatabaseAdapter]> = [
  ["jrct", { search: searchJrct, read: (p, s) => readJrct(p.id, s), guide: jrctGuide, examples: jrctExamples }],
  ["ctis", { search: searchCtis, read: (p, s) => readCtis(p.id, s), guide: ctisGuide, examples: ctisExamples }],
  [
    "euctr",
    { search: searchEuTrials, read: (p, s) => readEuTrial(p.id, s), guide: euctrGuide, examples: euctrExamples },
  ],
  [
    "drugsfda",
    { search: searchDrugsFda, read: (p, s) => readDrugsFda(p.id, s), guide: drugsFdaGuide, examples: drugsFdaExamples },
  ],
  [
    "ema",
    {
      search: searchEmaMedicines,
      read: (p, s) => readEmaMedicines(p.id, s),
      guide: emaGuide,
      examples: emaExamples,
    },
  ],
  [
    "eu_union",
    {
      search: searchUnionRegister,
      read: (p, s) => readUnionRegister(p.id, s),
      guide: unionRegisterGuide,
      examples: unionRegisterExamples,
    },
  ],
  [
    "uniprot",
    {
      search: searchUniprot,
      read: (p, s) => readUniprot(p.id, s),
      guide: uniprotGuide,
      examples: uniprotExamples,
      impliedValues: ["EXACT"],
    },
  ],
  ["hpa", { search: searchHpa, read: (p, s) => readHpa(p.id, s), guide: hpaGuide, examples: hpaExamples }],
  [
    "pubchem",
    { search: searchPubchem, read: (p, s) => readPubchem(p.id, s), guide: pubchemGuide, examples: pubchemExamples },
  ],
  [
    "chembl",
    { search: searchChembl, read: (p, s) => readChembl(p.id, s), guide: chemblGuide, examples: chemblExamples },
  ],
  [
    "reactome",
    {
      search: searchReactome,
      read: (p, s) => readReactome(p.id, s),
      guide: reactomeGuide,
      examples: reactomeExamples,
    },
  ],
  ["geo", { search: searchGeo, read: (p, s) => readGeo(p.id, s), guide: geoGuide, examples: geoExamples }],
  [
    "opentargets",
    {
      search: searchOpenTargets,
      read: (p, s) => readOpenTargets(p.id, s, p.dataCursor),
      guide: openTargetsGuide,
      examples: openTargetsExamples,
    },
  ],
  [
    "pmda",
    {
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
  ],
];

const builtinSearchMap = new Map<string, SearchProviderEntry>();
const builtinDownloadMap = new Map<string, DownloadProviderFactory>();
const builtinOcrMap = new Map<string, OcrProviderEntry>();
const builtinPdfSourceMap = new Map<string, PdfSourceProviderFactory>();
const builtinReferenceMap = new Map<string, ReferenceAdapter>();
const builtinFullTextMap = new Map<string, FullTextAdapter>();
const builtinDatabaseMap = new Map<string, DatabaseAdapter>(builtinDatabaseEntries);

function compileFullTextRules(
  fullTextMap: ReadonlyMap<string, FullTextAdapter>,
): ReadonlyArray<{ providerType: string; rule: FullTextStrategyRule }> {
  const rules: Array<{ providerType: string; rule: FullTextStrategyRule }> = [];
  for (const [providerType, adapter] of fullTextMap) {
    for (const rule of adapter.rules) rules.push({ providerType, rule });
  }
  return rules;
}

function buildSnapshot(plugins?: PluginProviderRegistrations): RegistrySnapshot {
  const merge = <V>(base: ReadonlyMap<string, V>, extra?: ReadonlyMap<string, V>): Map<string, V> => {
    const out = new Map<string, V>(base);
    if (extra != null) {
      for (const [k, v] of extra) out.set(k, v);
    }
    return out;
  };
  const fullText = merge(builtinFullTextMap, plugins?.fullText);
  return {
    search: merge(builtinSearchMap, plugins?.search),
    download: merge(builtinDownloadMap, plugins?.download),
    ocr: merge(builtinOcrMap, plugins?.ocr),
    pdfSource: merge(builtinPdfSourceMap, plugins?.pdfSource),
    reference: merge(builtinReferenceMap, plugins?.reference),
    fullText,
    database: merge(builtinDatabaseMap, plugins?.database),
    fullTextRules: compileFullTextRules(fullText),
    searchPluginOwners: new Map(plugins?.searchPluginOwners ?? []),
    referencePluginOwners: new Map(plugins?.referencePluginOwners ?? []),
  };
}

let activeSnapshot: RegistrySnapshot = buildSnapshot();
let currentPlugins: PluginProviderRegistrations | undefined;

// ── Built-in reservation check (prevents plugins from shadowing built-in provider IDs) ──

function idsFromSchemas(schemas: readonly { shape: Record<string, unknown> }[]): string[] {
  return schemas.flatMap((s) => {
    const id = literalDiscriminator(s as Parameters<typeof literalDiscriminator>[0]);
    return id != null ? [id] : [];
  });
}

export const RESERVED_BUILTIN_PROVIDER_IDS: Record<
  "ocr" | "search" | "download" | "pdfSource" | "fullText" | "reference" | "database",
  ReadonlySet<string>
> = {
  ocr: new Set<string>(idsFromSchemas(BUILTIN_OCR_SCHEMAS)),
  search: new Set<string>(idsFromSchemas(BUILTIN_SEARCH_SCHEMAS)),
  download: new Set<string>(idsFromSchemas(BUILTIN_DOWNLOAD_SCHEMAS)),
  pdfSource: new Set<string>(idsFromSchemas(BUILTIN_PDF_SOURCE_SCHEMAS)),
  fullText: new Set<string>(idsFromSchemas(BUILTIN_FULLTEXT_SCHEMAS)),
  reference: new Set<string>(BUILTIN_REFERENCE_PROVIDERS.map((p) => p.provider)),
  database: new Set<string>(builtinDatabaseSourceSchema.options),
};

export function isBuiltinProviderId(category: keyof typeof RESERVED_BUILTIN_PROVIDER_IDS, id: string): boolean {
  return RESERVED_BUILTIN_PROVIDER_IDS[category].has(id);
}

// ── Register helpers ──

export function toSearchProviderEntry<P extends SearchProviderConfig["provider"]>(
  adapter: SearchAdapter<P>,
): SearchProviderEntry {
  return {
    search: adapter.search as SearchProviderFactory,
    searchPlan: adapter.searchPlan != null ? (adapter.searchPlan as SearchPlanFactory) : null,
    lookupTitles: adapter.lookupTitles != null ? (adapter.lookupTitles as SearchTitleLookupFactory) : null,
    parallelRewrites: adapter.parallelRewrites === true,
  };
}

function registerSearch<P extends SearchProviderConfig["provider"]>(name: P, adapter: SearchAdapter<P>): void {
  builtinSearchMap.set(name, toSearchProviderEntry(adapter));
}

export function registerDownload(name: DownloadProviderConfig["provider"], factory: DownloadProviderFactory): void {
  builtinDownloadMap.set(name, factory);
}

function registerOcr<P extends OcrProviderConfig["provider"]>(name: P, adapter: OcrAdapter<P>): void {
  builtinOcrMap.set(name, { parse: adapter.parse as OcrProviderFactory, prewarm: adapter.prewarm ?? null });
}

function registerPdfSource<P extends PdfSourceProviderConfig["provider"]>(name: P, adapter: PdfSourceAdapter<P>): void {
  builtinPdfSourceMap.set(name, adapter.resolve as PdfSourceProviderFactory);
}

function registerFullText<P extends FullTextProviderConfig["provider"]>(name: P, adapter: FullTextAdapter<P>): void {
  builtinFullTextMap.set(name, {
    rules: adapter.rules,
    extract: adapter.extract as FullTextAdapter["extract"],
  });
}

/**
 * Atomically replace all runtime plugin provider registrations via a Copy-on-Write snapshot swap.
 * Concurrent readers holding references from the previous snapshot complete cleanly without observing
 * an empty or partially-built map.
 */
export function replacePluginProviders(plugins: PluginProviderRegistrations): void {
  const nextSnapshot = buildSnapshot(plugins);
  validateProviderScope(listKnownPublishers());
  currentPlugins = plugins;
  activeSnapshot = nextSnapshot;
}

/**
 * True only when a Reference provider and a Search provider with the same ID belong to the exact same
 * trust principal (both built-in, or both registered by the same `pluginId`), preventing cross-provider
 * or cross-plugin credential snooping.
 */
export function canShareSearchConfigWithReference(providerId: string): boolean {
  if (builtinSearchMap.has(providerId) && builtinReferenceMap.has(providerId)) return true;
  const searchOwner = activeSnapshot.searchPluginOwners.get(providerId);
  const refOwner = activeSnapshot.referencePluginOwners.get(providerId);
  return searchOwner != null && searchOwner === refOwner;
}

// ── Lookup functions (find* returns null when unloaded; get* throws) ──

export function findSearchProvider(name: string): SearchProviderEntry | null {
  return activeSnapshot.search.get(name) ?? null;
}

export function getSearchProvider(name: SearchProviderConfig["provider"]): SearchProviderEntry {
  const entry = findSearchProvider(name);
  if (entry == null) throw new Error(`[ProviderRegistry] Search provider not registered: ${name}`);
  return entry;
}

export function findDownloadProvider(name: string): DownloadProviderFactory | null {
  return activeSnapshot.download.get(name) ?? null;
}

export function getDownloadProvider(name: DownloadProviderConfig["provider"]): DownloadProviderFactory {
  const factory = findDownloadProvider(name);
  if (factory == null) throw new Error(`[ProviderRegistry] Download provider not registered: ${name}`);
  return factory;
}

export function findOcrProvider(name: string): OcrProviderEntry | null {
  return activeSnapshot.ocr.get(name) ?? null;
}

export function getOcrProvider(name: OcrProviderConfig["provider"]): OcrProviderFactory {
  const entry = findOcrProvider(name);
  if (entry == null) throw new Error(`[ProviderRegistry] OCR provider not registered: ${name}`);
  return entry.parse;
}

/** The provider's background warm-up, or null when it has nothing to load ahead (a remote service or unloaded plugin). */
export function getOcrPrewarm(name: OcrProviderConfig["provider"]): (() => void) | null {
  return findOcrProvider(name)?.prewarm ?? null;
}

export function findPdfSourceProvider(name: string): PdfSourceProviderFactory | null {
  return activeSnapshot.pdfSource.get(name) ?? null;
}

export function getPdfSourceProvider(name: PdfSourceProviderConfig["provider"]): PdfSourceProviderFactory {
  const factory = findPdfSourceProvider(name);
  if (factory == null) throw new Error(`[ProviderRegistry] PdfSource provider not registered: ${name}`);
  return factory;
}

export function findReferenceProvider(name: string): ReferenceAdapter | null {
  return activeSnapshot.reference.get(name) ?? null;
}

export function getReferenceProvider(name: ReferenceProviderConfig["provider"]): ReferenceAdapter {
  const adapter = findReferenceProvider(name);
  if (adapter == null) throw new Error(`[ProviderRegistry] Reference provider not registered: ${name}`);
  return adapter;
}

export function findFullTextProvider(name: string): FullTextAdapter | null {
  return activeSnapshot.fullText.get(name) ?? null;
}

export function listFullTextApiRules(): ReadonlyArray<{ providerType: string; rule: FullTextStrategyRule }> {
  return activeSnapshot.fullTextRules;
}

export function findDatabaseProvider(source: string): DatabaseAdapter | null {
  return activeSnapshot.database.get(source) ?? null;
}

export function getDatabaseProvider(source: DatabaseSource): DatabaseAdapter {
  const entry = findDatabaseProvider(source);
  if (entry == null) throw new Error(`[ProviderRegistry] Database provider not registered: ${source}`);
  return entry;
}

/** Every registered database (built-ins in guide order, followed by active plugin databases). */
export function listDatabaseProviders(): Array<DatabaseAdapter & { source: DatabaseSource }> {
  const out: Array<DatabaseAdapter & { source: DatabaseSource }> = [];
  for (const [source, adapter] of activeSnapshot.database) {
    out.push({ ...adapter, source });
  }
  return out;
}

/** Databases currently enabled and configured for live queries and guide advertising. */
export function listActiveDatabaseProviders(): Array<DatabaseAdapter & { source: DatabaseSource }> {
  return listDatabaseProviders().filter((adapter) => adapter.isUsable == null || adapter.isUsable());
}

// ── UI Catalog generation ──

export function buildProviderCatalog(): ProviderCatalog {
  const dyn = getDynamicProviderSchemas();
  const buildCategory = (
    builtins: readonly Parameters<typeof extractProviderUiDescriptor>[0][],
    plugins: readonly { schema: Parameters<typeof extractProviderUiDescriptor>[0]; pluginId: string }[],
  ) => [
    ...builtins.map((s) => extractProviderUiDescriptor(s, "builtin")),
    ...plugins.map((p) => extractProviderUiDescriptor(p.schema, "plugin", p.pluginId)),
  ];

  return providerCatalogSchema.parse({
    registryVersion: getSchemaRegistryVersion(),
    ocr: buildCategory(BUILTIN_OCR_SCHEMAS, dyn.ocr),
    search: buildCategory(BUILTIN_SEARCH_SCHEMAS, dyn.search),
    download: buildCategory(BUILTIN_DOWNLOAD_SCHEMAS, dyn.download),
    pdfSource: buildCategory(BUILTIN_PDF_SOURCE_SCHEMAS, dyn.pdfSource),
    fullText: buildCategory(BUILTIN_FULLTEXT_SCHEMAS, dyn.fullText),
    databaseConfigs: dyn.database.map((p) => extractProviderUiDescriptor(p.schema, "plugin", p.pluginId)),
    reference: getLiveReferenceProviders(),
    databases: listDatabaseSourceInfos().map((d) => ({
      source: d.source,
      displayName: d.info.displayName,
      category: d.info.category,
      origin: d.origin,
      ...(d.pluginId != null ? { pluginId: d.pluginId } : {}),
    })),
  });
}

// ── Static registration ──

/**
 * Import all built-in providers and register them. Call once at startup.
 */
export function registerAllProviders(): void {
  registerSearchProviders();
  registerDownloadProviders();
  registerOcrProviders();
  registerFullTextExtractors();
  registerPdfSourceProviders();
  builtinReferenceMap.set("openalex", openalexReferences);
  builtinReferenceMap.set("semantic_scholar", s2References);
  builtinReferenceMap.set("crossref", crossrefReferences);
  // Confirm every built-in database key has metadata in BUILTIN_DATABASE_SOURCES.
  for (const key of builtinDatabaseMap.keys()) {
    if (!Object.hasOwn(BUILTIN_DATABASE_SOURCES, key)) {
      throw new Error(`[ProviderRegistry] Built-in database "${key}" missing from BUILTIN_DATABASE_SOURCES`);
    }
  }
  activeSnapshot = buildSnapshot(currentPlugins);
  validateProviderScope(listKnownPublishers());
}

function registerSearchProviders(): void {
  registerSearch("semantic_scholar", s2);
  registerSearch("crossref", crossref);
  registerSearch("openalex", openalex);
  registerSearch("arxiv", arxiv);
  registerSearch("pubmed", pubmed);
  registerSearch("biorxiv", biorxiv);
  registerSearch("core", core);
}

function registerDownloadProviders(): void {
  registerDownload("fetch", (_cfg, url, savePath, timeoutMs, signal) =>
    fetchDownload.download(url, savePath, timeoutMs, signal),
  );
}

function registerOcrProviders(): void {
  registerOcr("paddleocr", paddleOcr);
  registerOcr("mineru", mineru);
  registerOcr("glm_ocr", glmOcr);
  registerOcr("local_docling", localDocling);
}

function registerFullTextExtractors(): void {
  registerFullText("elsevier_api", elsevierFullTextAdapter);
  registerFullText("springer_api", springerFullTextAdapter);
}

function registerPdfSourceProviders(): void {
  registerPdfSource("scihub", scihub);
  registerPdfSource("unpaywall", unpaywall);
  registerPdfSource("wiley_tdm", wileyTdm);
  registerPdfSource("oa_direct", oaDirect);
}
