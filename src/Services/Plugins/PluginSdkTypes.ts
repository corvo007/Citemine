/**
 * Type contracts and shared stateless utilities exposed by `@citemine/plugin-sdk`.
 */

import { XMLParser } from "fast-xml-parser";
import type { Impit } from "impit";
import pMap from "p-map";
import type { CookieJar } from "tough-cookie";
import { z } from "zod";
import { getPreprintPdfUrl } from "@/Lib/Acquisition/PreprintUrls";
import { urlHostname } from "@/Lib/Acquisition/UrlHost";
import { BoundedMap } from "@/Lib/Concurrency/BoundedMap";
import { abortableSleep, parseRetryAfter, withRetry } from "@/Lib/Concurrency/Retry";
import {
  BadRequestError,
  NotFoundError,
  ProviderError,
  RateLimitError,
  ServiceUnavailableError,
  TimeoutError,
} from "@/Lib/Errors/ApiError";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import type { HttpClientLike, HttpResponse } from "@/Lib/HttpClient";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import { normalizePaperType } from "@/Lib/Paper/PaperTypeNormalize";
import { retractedByTitle } from "@/Lib/Paper/WorkIdentity";
import { parseEach } from "@/Lib/ParseEach";
import type { ManagedPluginTimers } from "@/Lib/Plugins/PluginLoader";
import type {
  DatabaseAdapter,
  DownloadProviderFactory,
  OcrProviderEntry,
  PdfSourceProviderFactory,
  SearchProviderEntry,
} from "@/Lib/ProviderRouting/ProviderRegistry";
import { batchLookupS2, normalizeS2Paper, s2PaperSchema } from "@/Providers/Clients/SemanticScholar";
import {
  databaseFetch,
  databaseJson,
  pageOffset,
  parseUpstreamSchema,
  recordFromKeys,
  recordFromSections,
  searchCursor,
  searchToken,
} from "@/Providers/Domain/DatabaseShared";
import { parsePmcXml } from "@/Providers/FullText/JatsXml";
import { sectionsToMarkdown } from "@/Providers/FullText/PublisherXml";
import type {
  ApiExtractionInput,
  FullTextAdapter,
  FullTextResult,
  FullTextStrategyRule,
} from "@/Providers/FullText/Types";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { postProcessOnlineRegions } from "@/Providers/OCR/PostProcessor";
import type { ReferenceAdapter, ReferenceLookupIds, ReferenceSourceConfig } from "@/Providers/References/Types";
import { MOST_CITED_PER_PHRASE, MOST_CITED_PHRASES, type SearchPlanOptions } from "@/Providers/Search/Types";
import type {
  DatabaseExample,
  DatabasePage,
  DatabaseRead,
  DatabaseRecord,
  DatabaseSearch,
  DatabaseSourceInfo,
  RegisteredPluginDatabaseSource,
} from "@/Types/Database";
import type { PLUGIN_HOST_API_VERSION, PluginRegisteredProviders } from "@/Types/Plugins";
import type { RegisteredPluginReferenceEntry, RegisteredPluginSchemaEntry } from "@/Types/ProviderSettings";
import type { QueryPlan } from "@/Types/Query";
import type { ContentRegion, NormalizedPaper } from "@/Types/Retrieval";

export type ImpitInit = NonNullable<ConstructorParameters<typeof Impit>[0]>;
export type ImpitFetchOpts = NonNullable<Parameters<Impit["fetch"]>[1]>;

export interface PluginLogger {
  debug(msg: string, extra?: Record<string, unknown>): void;
  info(msg: string, extra?: Record<string, unknown>): void;
  warn(msg: string, extra?: Record<string, unknown>): void;
  error(msg: string, extra?: Record<string, unknown>): void;
}

export interface PluginHttpSessionOptions {
  browser?: ImpitInit["browser"];
  proxyUrl?: string;
  timeoutMs?: number;
  cookieJar?: CookieJar;
  targetUrl?: string;
}

export interface PluginSearchAdapterSpec<C = Record<string, unknown>> {
  schema: z.ZodObject<z.ZodRawShape>;
  adapter: {
    parallelRewrites?: boolean;
    search(config: C, plan: QueryPlan, plain: string, limit: number, signal: AbortSignal): Promise<NormalizedPaper[]>;
    searchPlan?(
      config: C,
      plan: QueryPlan,
      limit: number,
      options: SearchPlanOptions,
      signal: AbortSignal,
    ): Promise<NormalizedPaper[]>;
    lookupTitles?(config: C, titles: string[], signal: AbortSignal): Promise<PromiseSettledResult<NormalizedPaper[]>[]>;
  };
}

export interface PluginReferenceAdapterSpec {
  provider: string;
  title: string;
  adapter: {
    paperReferences(
      paper: ReferenceLookupIds,
      limit: number,
      config: ReferenceSourceConfig,
      signal: AbortSignal,
    ): Promise<NormalizedPaper[]> | null;
    referenceIds(
      papers: ReferenceLookupIds[],
      config: ReferenceSourceConfig,
      signal: AbortSignal,
    ): Promise<Map<string, string[]>>;
    works(ids: string[], config: ReferenceSourceConfig, signal: AbortSignal): Promise<NormalizedPaper[]>;
  };
}

export interface PluginPdfSourceAdapterSpec<C = Record<string, unknown>> {
  schema: z.ZodObject<z.ZodRawShape>;
  adapter: {
    resolve(config: C, doi: string, signal: AbortSignal): Promise<string[]>;
  };
}

export interface PluginDownloadAdapterSpec<C = Record<string, unknown>> {
  schema: z.ZodObject<z.ZodRawShape>;
  adapter: {
    download(input: {
      config?: C;
      url: string;
      timeoutMs: number;
      signal: AbortSignal;
    }): Promise<{ bytes: Uint8Array; httpStatus?: number }>;
  };
}

export interface PluginFullTextAdapterSpec<C = Record<string, unknown>> {
  schema: z.ZodObject<z.ZodRawShape>;
  rules: readonly FullTextStrategyRule[];
  adapter: {
    extract(input: ApiExtractionInput<C> & { signal: AbortSignal }): Promise<FullTextResult>;
  };
}

export interface PluginOnlineOcrInput<C = Record<string, unknown>> {
  config: C;
  pdfBytes: Uint8Array;
  fileName: string;
  skipImages: boolean;
  signal: AbortSignal;
}

export interface PluginOcrAdapterSpec<C = Record<string, unknown>> {
  schema: z.ZodObject<z.ZodRawShape>;
  adapter: {
    parse(input: PluginOnlineOcrInput<C>): Promise<ContentRegion[]>;
  };
}

export interface PluginDomainDatabaseSpec<C = Record<string, unknown>> {
  source: string;
  /** Optional settings schema (`provider: z.literal("<source>")`) for databases requiring user configuration. */
  schema?: z.ZodObject<z.ZodRawShape>;
  info: {
    displayName: string;
    category: "clinical_regulatory" | "scientific";
    mentionPattern: RegExp;
    taxonId?: boolean;
    resources?: DatabaseSourceInfo["resources"];
    dataCursorIdPrefix?: string | null;
  };
  adapter: {
    guide: string;
    examples?: readonly DatabaseExample[];
    impliedValues?: readonly string[];
    search(params: DatabaseSearch, signal: AbortSignal, config: C): Promise<DatabasePage>;
    read(params: DatabaseRead, signal: AbortSignal, config: C): Promise<DatabaseRecord>;
  };
}

export const pluginUtilities = Object.freeze({
  withRetry,
  parseRetryAfter,
  abortableSleep,
  BoundedMap,
  XMLParser,
  pMap,
  parseEach,
  cleanAbstractText,
  plainMetadataText,
  normalizePaperType,
  retractedByTitle,
  urlHostname,
  getPreprintPdfUrl,
  s2PaperSchema,
  normalizeS2Paper,
  batchLookupS2,
  MOST_CITED_PER_PHRASE,
  MOST_CITED_PHRASES,
  markdownToRegions,
  postProcessOnlineRegions,
  parsePmcXml,
  sectionsToMarkdown,
  recordFromSections,
  recordFromKeys,
  databaseFetch,
  databaseJson,
  parseUpstreamSchema,
  pageOffset,
  searchCursor,
  searchToken,
  errors: Object.freeze({
    ProviderError,
    RateLimitError,
    TimeoutError,
    BadRequestError,
    NotFoundError,
    ServiceUnavailableError,
  }),
});

export interface PluginActivationContext {
  readonly pluginId: string;
  readonly apiVersion: typeof PLUGIN_HOST_API_VERSION;
  readonly signal: AbortSignal;
  readonly timers: ManagedPluginTimers;
  readonly log: PluginLogger;
  readonly utils: typeof pluginUtilities;
  readonly http: {
    fetch(url: string, opts?: ImpitFetchOpts): Promise<HttpResponse>;
  };
  createCookieJar(): CookieJar;
  createHttpSession(opts?: PluginHttpSessionOptions): HttpClientLike;
  onDispose(fn: () => void | Promise<void>): void;
  registerSearch<C = Record<string, unknown>>(spec: PluginSearchAdapterSpec<C>): void;
  registerReference(spec: PluginReferenceAdapterSpec): void;
  registerPdfSource<C = Record<string, unknown>>(spec: PluginPdfSourceAdapterSpec<C>): void;
  registerDownload<C = Record<string, unknown>>(spec: PluginDownloadAdapterSpec<C>): void;
  registerFullText<C = Record<string, unknown>>(spec: PluginFullTextAdapterSpec<C>): void;
  registerOcr<C = Record<string, unknown>>(spec: PluginOcrAdapterSpec<C>): void;
  registerDomainDatabase<S extends z.ZodObject<z.ZodRawShape>>(
    spec: PluginDomainDatabaseSpec<z.infer<S>> & { schema: S },
  ): void;
  registerDomainDatabase<C = Record<string, unknown>>(spec: PluginDomainDatabaseSpec<C>): void;
}

export const PLUGIN_SDK_MODULE = Object.freeze({
  z,
  definePlugin: (activate: (ctx: PluginActivationContext) => void | Promise<void>) => ({ activate }),
  ProviderError,
  RateLimitError,
  TimeoutError,
  BadRequestError,
  NotFoundError,
  ServiceUnavailableError,
  MOST_CITED_PER_PHRASE,
  MOST_CITED_PHRASES,
});

export interface ClaimedProviderIds {
  ocr: ReadonlySet<string>;
  search: ReadonlySet<string>;
  download: ReadonlySet<string>;
  pdfSource: ReadonlySet<string>;
  fullText: ReadonlySet<string>;
  reference: ReadonlySet<string>;
  database: ReadonlySet<string>;
}

export interface StagedPluginArtifacts {
  readonly search: Map<string, SearchProviderEntry>;
  readonly download: Map<string, DownloadProviderFactory>;
  readonly ocr: Map<string, OcrProviderEntry>;
  readonly pdfSource: Map<string, PdfSourceProviderFactory>;
  readonly reference: Map<string, ReferenceAdapter>;
  readonly fullText: Map<string, FullTextAdapter>;
  readonly database: Map<string, DatabaseAdapter>;
  readonly ocrSchemas: RegisteredPluginSchemaEntry[];
  readonly searchSchemas: RegisteredPluginSchemaEntry[];
  readonly downloadSchemas: RegisteredPluginSchemaEntry[];
  readonly pdfSourceSchemas: RegisteredPluginSchemaEntry[];
  readonly fullTextSchemas: RegisteredPluginSchemaEntry[];
  readonly databaseSchemas: RegisteredPluginSchemaEntry[];
  readonly referenceEntries: RegisteredPluginReferenceEntry[];
  readonly databaseInfos: RegisteredPluginDatabaseSource[];
  readonly secretFieldsByProvider: Record<string, string[]>;
  toRegisteredSummary(): PluginRegisteredProviders;
}
