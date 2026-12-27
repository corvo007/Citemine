/**
 * Settings schemas for the OCR, search, download, PDF-source, full-text and reference providers, online search and journal quality.
 * Each provider's schema is its whole description to the rest of the code: defaults for a new entry, `secret` and
 * `required` field metadata and a `title` (read by Lib/ProviderRouting/ProviderFields.ts), so no caller names a provider.
 *
 * Runtime plugins register additional schemas into the live unions via `setDynamicProviderSchemas`. Persisted arrays
 * validate loaded providers (built-in or plugin) strictly against their exact schema, while preserving unloaded plugin
 * entries in-place as opaque tombstones so credentials and cascade order survive across plugin reloads/unloads.
 */

import { z } from "zod";
import { createDynamicSchema } from "./DynamicSchema";

/** A service address: http(s) only — `new URL` also parses "localhost:8000" (scheme "localhost:") and ftp://. */
export const httpUrlSchema = z.url({ protocol: /^https?$/, error: "Use an http:// or https:// address" });

// --- OCR Provider (each provider is independently configured) ---
export const paddleOcrProviderSchema = z
  .object({
    provider: z.literal("paddleocr"),
    enabled: z.boolean().default(true),
    /** AI Studio access token (aistudio.baidu.com/account/accessToken): the async jobs API takes any account's token. */
    token: z.string().default("").meta({ secret: true, required: true }),
    // The whole job, upload to result: 7–8-page papers took 40–617 s in the AI Studio queue (11-10).
    timeoutMs: z.number().int().positive().default(900000),
  })
  .meta({ title: "PaddleOCR" });

export const mineruProviderSchema = z
  .object({
    provider: z.literal("mineru"),
    enabled: z.boolean().default(true),
    token: z.string().default("").meta({ secret: true, required: true }),
    modelVersion: z.enum(["pipeline", "vlm"]).default("vlm"),
    apiUrl: httpUrlSchema.default("https://mineru.net/api/v4"),
    timeoutMs: z.number().int().positive().default(180000),
  })
  .meta({ title: "MinerU" });

export const glmOcrProviderSchema = z
  .object({
    provider: z.literal("glm_ocr"),
    enabled: z.boolean().default(true),
    apiKey: z.string().default("").meta({ secret: true, required: true }),
    timeoutMs: z.number().int().positive().default(60000),
  })
  .meta({ title: "GLM OCR" });

export const localDoclingProviderSchema = z
  .object({
    provider: z.literal("local_docling"),
    enabled: z.boolean().default(true),
    confidenceThreshold: z.number().default(0.25),
    enableTableRecognition: z.boolean().default(true),
  })
  .meta({ title: "Local Docling" });

export const BUILTIN_OCR_SCHEMAS = [
  localDoclingProviderSchema,
  paddleOcrProviderSchema,
  mineruProviderSchema,
  glmOcrProviderSchema,
] as const;

export const builtinOcrProviderSchema = z.discriminatedUnion("provider", [...BUILTIN_OCR_SCHEMAS]);
export type BuiltinOcrProviderConfig = z.infer<typeof builtinOcrProviderSchema>;

// --- Search Providers (fan-out: all providers searched in parallel) ---
// `abstractRank`: lower = more trusted when deduplicating a paper across sources (PubMed MEDLINE curated first,
// author preprints next, S2 plain text, publisher Crossref deposit, CORE harvest, OpenAlex inverted-index rebuild).
export const s2SearchProviderSchema = z
  .object({
    provider: z.literal("semantic_scholar"),
    enabled: z.boolean().default(true),
    /** Optional: keyless requests work on a shared rate limit. */
    apiKey: z.string().default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "Semantic Scholar", abstractRank: 4 });

export const crossrefSearchProviderSchema = z
  .object({
    provider: z.literal("crossref"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "CrossRef", reportTitle: "Crossref", abstractRank: 6 });

export const openalexSearchProviderSchema = z
  .object({
    provider: z.literal("openalex"),
    enabled: z.boolean().default(true),
    /** Free personal key with its own daily budget; keyless requests share one budget per IP. */
    apiKey: z.string().default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "OpenAlex", abstractRank: 8 });

export const arxivSearchProviderSchema = z
  .object({
    provider: z.literal("arxiv"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "arXiv", abstractRank: 2 });

export const pubmedSearchProviderSchema = z
  .object({
    provider: z.literal("pubmed"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "PubMed", abstractRank: 1 });

export const biorxivSearchProviderSchema = z
  .object({
    provider: z.literal("biorxiv"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "bioRxiv", abstractRank: 3 });

export const coreSearchProviderSchema = z
  .object({
    provider: z.literal("core"),
    enabled: z.boolean().default(true),
    /** Optional: keyless requests are rate-limited. */
    apiKey: z.string().default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "CORE", abstractRank: 7 });

export const BUILTIN_SEARCH_SCHEMAS = [
  s2SearchProviderSchema,
  crossrefSearchProviderSchema,
  openalexSearchProviderSchema,
  arxivSearchProviderSchema,
  pubmedSearchProviderSchema,
  biorxivSearchProviderSchema,
  coreSearchProviderSchema,
] as const;

export const builtinSearchProviderSchema = z.discriminatedUnion("provider", [...BUILTIN_SEARCH_SCHEMAS]);
export type BuiltinSearchProviderConfig = z.infer<typeof builtinSearchProviderSchema>;

// --- Download Providers (fallback chain: tried in order until one succeeds) ---
export const fetchDownloadProviderSchema = z
  .object({
    provider: z.literal("fetch"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(30000),
  })
  .meta({ title: "Fetch" });

export const extensionDownloadProviderSchema = z
  .object({
    provider: z.literal("browser_extension"),
    enabled: z.boolean().default(true),
    /** One paper's run in the browser, counted from when the extension picks it up. */
    timeoutMs: z.number().int().positive().default(45000),
  })
  .meta({ title: "Browser connector", titleKey: "settings.connectorTitle" });

export const BUILTIN_DOWNLOAD_SCHEMAS = [extensionDownloadProviderSchema, fetchDownloadProviderSchema] as const;

export const builtinDownloadProviderSchema = z.discriminatedUnion("provider", [...BUILTIN_DOWNLOAD_SCHEMAS]);
export type BuiltinDownloadProviderConfig = z.infer<typeof builtinDownloadProviderSchema>;

// --- PDF Source Providers (fallback chain: tried in order until one succeeds) ---
export const scihubPdfSourceSchema = z
  .object({
    provider: z.literal("scihub"),
    enabled: z.boolean().default(true),
    mirror: httpUrlSchema.default("https://sci-hub.se").meta({ required: true }),
    timeoutMs: z.number().int().positive().default(10000),
    /** Skip HEAD validation before download (default: false) */
    skipHeadValidation: z.boolean().default(false),
  })
  .meta({ title: "Sci-Hub" });

export const unpaywallPdfSourceSchema = z
  .object({
    provider: z.literal("unpaywall"),
    enabled: z.boolean().default(true),
    /** A new entry starts empty (a default skips validation); saving it still needs an address. */
    email: z.string().min(1).default("").meta({ secret: true, required: true }),
    timeoutMs: z.number().int().positive().default(10000),
    /** Skip HEAD: url_for_pdf is pre-verified; HEAD fails on Cloudflare-protected sites (MDPI, OUP) */
    skipHeadValidation: z.boolean().default(true),
  })
  .meta({ title: "Unpaywall" });

export const wileyTdmPdfSourceSchema = z
  .object({
    provider: z.literal("wiley_tdm"),
    enabled: z.boolean().default(true),
    token: z.string().default("").meta({ secret: true, required: true }),
    timeoutMs: z.number().int().positive().default(30000),
    /** Skip HEAD: signed/temporary URLs, HEAD would consume the one-time signature */
    skipHeadValidation: z.boolean().default(true),
  })
  .meta({ title: "Wiley TDM", publishers: ["wiley"] });

export const oaDirectPdfSourceSchema = z
  .object({
    provider: z.literal("oa_direct"),
    enabled: z.boolean().default(true),
    skipHeadValidation: z.boolean().default(false),
  })
  .meta({ title: "OA Direct" });

export const BUILTIN_PDF_SOURCE_SCHEMAS = [
  oaDirectPdfSourceSchema,
  unpaywallPdfSourceSchema,
  scihubPdfSourceSchema,
  wileyTdmPdfSourceSchema,
] as const;

export const builtinPdfSourceProviderSchema = z.discriminatedUnion("provider", [...BUILTIN_PDF_SOURCE_SCHEMAS]);
export type BuiltinPdfSourceProviderConfig = z.infer<typeof builtinPdfSourceProviderSchema>;

// --- Full-text Extraction Providers ---

export const elsevierFullTextProviderSchema = z
  .object({
    provider: z.literal("elsevier_api"),
    enabled: z.boolean().default(true),
    apiKey: z.string().default("").meta({ secret: true, required: true }),
    insttoken: z.string().default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(30000),
  })
  .meta({ title: "Elsevier API" });

export const springerFullTextProviderSchema = z
  .object({
    provider: z.literal("springer_api"),
    enabled: z.boolean().default(true),
    apiKey: z.string().default("").meta({ secret: true, required: true }),
    timeoutMs: z.number().int().positive().default(30000),
  })
  .meta({ title: "Springer API" });

export const htmlScraperFullTextProviderSchema = z
  .object({
    provider: z.literal("html_scraper"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(30000),
  })
  .meta({ title: "HTML Scraper" });

export const BUILTIN_FULLTEXT_SCHEMAS = [
  htmlScraperFullTextProviderSchema,
  elsevierFullTextProviderSchema,
  springerFullTextProviderSchema,
] as const;

export const builtinFullTextProviderSchema = z.discriminatedUnion("provider", [...BUILTIN_FULLTEXT_SCHEMAS]);
export type BuiltinFullTextProviderConfig = z.infer<typeof builtinFullTextProviderSchema>;

// --- Reference Providers ---

export const BUILTIN_REFERENCE_PROVIDERS = [
  { provider: "openalex", title: "OpenAlex" },
  { provider: "semantic_scholar", title: "Semantic Scholar" },
  { provider: "crossref", title: "CrossRef" },
] as const;

export const referenceProviderSchema = z.object({
  provider: z.string().min(1),
  enabled: z.boolean().default(true),
});
export type ReferenceProviderConfig = z.infer<typeof referenceProviderSchema>;

/**
 * OpenAlex first (fifty papers' reference lists per batch request), followed by Semantic Scholar's
 * Graph API and Crossref. Runtime plugins can register additional reference sources.
 */
export const DEFAULT_REFERENCE_PROVIDERS: ReferenceProviderConfig[] = [
  { provider: "openalex", enabled: true },
  { provider: "semantic_scholar", enabled: true },
  { provider: "crossref", enabled: true },
];

// --- Dynamic Plugin Schema Composition & Tolerant Tombstone Validation ---

export interface RegisteredPluginSchemaEntry {
  provider: string;
  pluginId: string;
  schema: z.ZodObject<z.ZodRawShape>;
}

export interface RegisteredPluginReferenceEntry {
  provider: string;
  title: string;
  pluginId: string;
}

export interface DynamicProviderSchemaState {
  ocr: readonly RegisteredPluginSchemaEntry[];
  search: readonly RegisteredPluginSchemaEntry[];
  download: readonly RegisteredPluginSchemaEntry[];
  pdfSource: readonly RegisteredPluginSchemaEntry[];
  fullText: readonly RegisteredPluginSchemaEntry[];
  database: readonly RegisteredPluginSchemaEntry[];
  reference: readonly RegisteredPluginReferenceEntry[];
}

const emptyDynamicState: DynamicProviderSchemaState = {
  ocr: [],
  search: [],
  download: [],
  pdfSource: [],
  fullText: [],
  database: [],
  reference: [],
};

let dynamicSchemas: DynamicProviderSchemaState = emptyDynamicState;
let schemaRegistryVersion = 0;
const providerSchemaInvalidators = new Set<() => void>();

export function onProviderSchemaInvalidate(clear: () => void): void {
  providerSchemaInvalidators.add(clear);
}

function literalProviderOf(schema: z.ZodObject<z.ZodRawShape>): string {
  const tag = schema.shape["provider"];
  if (tag instanceof z.ZodLiteral && tag.values.size === 1) {
    const val = [...tag.values][0];
    if (typeof val === "string") return val;
  }
  throw new Error("Provider schema must have a string literal `provider` field");
}

function buildDiscriminated(
  builtins: readonly z.ZodObject<z.ZodRawShape>[],
  plugins: readonly RegisteredPluginSchemaEntry[],
) {
  const all = [...builtins, ...plugins.map((p) => p.schema)];
  // BUILTIN_*_SCHEMAS always has >= 2 items, so discriminatedUnion tuple requirement is satisfied.
  return z.discriminatedUnion("provider", all as [z.ZodObject<z.ZodRawShape>, ...z.ZodObject<z.ZodRawShape>[]]);
}

let liveOcrUnion = buildDiscriminated(BUILTIN_OCR_SCHEMAS, []);
let liveSearchUnion = buildDiscriminated(BUILTIN_SEARCH_SCHEMAS, []);
let liveDownloadUnion = buildDiscriminated(BUILTIN_DOWNLOAD_SCHEMAS, []);
let livePdfSourceUnion = buildDiscriminated(BUILTIN_PDF_SOURCE_SCHEMAS, []);
let liveFullTextUnion = buildDiscriminated(BUILTIN_FULLTEXT_SCHEMAS, []);
let liveDatabaseUnion: { readonly options: readonly z.ZodObject<z.ZodRawShape>[] } = { options: [] };

/** Atomically swap all plugin provider schemas and rebuild live discriminated unions. */
export function setDynamicProviderSchemas(next: DynamicProviderSchemaState): number {
  const nextOcr = buildDiscriminated(BUILTIN_OCR_SCHEMAS, next.ocr);
  const nextSearch = buildDiscriminated(BUILTIN_SEARCH_SCHEMAS, next.search);
  const nextDownload = buildDiscriminated(BUILTIN_DOWNLOAD_SCHEMAS, next.download);
  const nextPdfSource = buildDiscriminated(BUILTIN_PDF_SOURCE_SCHEMAS, next.pdfSource);
  const nextFullText = buildDiscriminated(BUILTIN_FULLTEXT_SCHEMAS, next.fullText);
  const nextDatabase = { options: next.database.map((p) => p.schema) };

  dynamicSchemas = next;
  liveOcrUnion = nextOcr;
  liveSearchUnion = nextSearch;
  liveDownloadUnion = nextDownload;
  livePdfSourceUnion = nextPdfSource;
  liveFullTextUnion = nextFullText;
  liveDatabaseUnion = nextDatabase;
  schemaRegistryVersion++;
  for (const clear of providerSchemaInvalidators) clear();
  return schemaRegistryVersion;
}

export function getDynamicProviderSchemas(): DynamicProviderSchemaState {
  return dynamicSchemas;
}

export function getSchemaRegistryVersion(): number {
  return schemaRegistryVersion;
}

export const getLiveOcrUnion = () => liveOcrUnion;
export const getLiveSearchUnion = () => liveSearchUnion;
export const getLiveDownloadUnion = () => liveDownloadUnion;
export const getLivePdfSourceUnion = () => livePdfSourceUnion;
export const getLiveFullTextUnion = () => liveFullTextUnion;
export const getLiveDatabaseUnion = () => liveDatabaseUnion;

export function getLiveSearchProviderIds(): [string, ...string[]] {
  const ids = liveSearchUnion.options.map((o) => literalProviderOf(o));
  return ids as [string, ...string[]];
}

export function getLiveReferenceProviders(): Array<{
  provider: string;
  title: string;
  origin: "builtin" | "plugin";
  pluginId?: string;
}> {
  return [
    ...BUILTIN_REFERENCE_PROVIDERS.map((p) => ({ provider: p.provider, title: p.title, origin: "builtin" as const })),
    ...dynamicSchemas.reference.map((p) => ({
      provider: p.provider,
      title: p.title,
      origin: "plugin" as const,
      pluginId: p.pluginId,
    })),
  ];
}

export function isKnownReferenceProvider(provider: string): boolean {
  return (
    BUILTIN_REFERENCE_PROVIDERS.some((p) => p.provider === provider) ||
    dynamicSchemas.reference.some((p) => p.provider === provider)
  );
}

// Category-invariant fallback envelopes for unloaded/plugin provider tombstones.
// Each carries a `.refine((p) => !known.has(p))` guard at validation time so loaded providers NEVER fall
// through to the loose envelope when one of their fields fails validation.
const baseDynamicOcrSchema = z.object({ provider: z.string().min(1), enabled: z.boolean().default(true) }).loose();
const baseDynamicSearchSchema = z
  .object({
    provider: z.string().min(1),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .loose();
const baseDynamicDownloadSchema = z
  .object({
    provider: z.string().min(1),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(30000),
  })
  .loose();
const baseDynamicPdfSourceSchema = z
  .object({
    provider: z.string().min(1),
    enabled: z.boolean().default(true),
    skipHeadValidation: z.boolean().default(false),
  })
  .loose();
const baseDynamicFullTextSchema = z
  .object({
    provider: z.string().min(1),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(30000),
  })
  .loose();
const baseDynamicDatabaseSchema = z.object({ provider: z.string().min(1), enabled: z.boolean().default(true) }).loose();

function createTolerantProviderSchema<T>(
  getUnion: () => ReturnType<typeof buildDiscriminated>,
  baseEnvelope: z.ZodType<T>,
  buildFallback: (knownIds: ReadonlySet<string>) => z.ZodType<T>,
): z.ZodType<T> {
  return createDynamicSchema(
    getSchemaRegistryVersion,
    (): z.ZodType<T> => {
      const union = getUnion();
      const known = new Set(union.options.map((o) => literalProviderOf(o)));
      return z.union([union.transform((val): T => baseEnvelope.parse(val)), buildFallback(known)]);
    },
    onProviderSchemaInvalidate,
  );
}

function unknownTag(knownIds: ReadonlySet<string>) {
  return z
    .string()
    .min(1)
    .refine((p) => !knownIds.has(p), { message: "Known provider failed schema validation" });
}

export type OcrProviderConfig = BuiltinOcrProviderConfig | z.infer<typeof baseDynamicOcrSchema>;
export type SearchProviderConfig = BuiltinSearchProviderConfig | z.infer<typeof baseDynamicSearchSchema>;
export type DownloadProviderConfig = BuiltinDownloadProviderConfig | z.infer<typeof baseDynamicDownloadSchema>;
export type PdfSourceProviderConfig = BuiltinPdfSourceProviderConfig | z.infer<typeof baseDynamicPdfSourceSchema>;
export type FullTextProviderConfig = BuiltinFullTextProviderConfig | z.infer<typeof baseDynamicFullTextSchema>;
export type DatabaseProviderConfig = z.infer<typeof baseDynamicDatabaseSchema>;

export const ocrProviderSchema: z.ZodType<OcrProviderConfig> = createTolerantProviderSchema(
  getLiveOcrUnion,
  baseDynamicOcrSchema,
  (known) => baseDynamicOcrSchema.extend({ provider: unknownTag(known) }),
);
export const searchProviderSchema: z.ZodType<SearchProviderConfig> = createTolerantProviderSchema(
  getLiveSearchUnion,
  baseDynamicSearchSchema,
  (known) => baseDynamicSearchSchema.extend({ provider: unknownTag(known) }),
);
export const downloadProviderSchema: z.ZodType<DownloadProviderConfig> = createTolerantProviderSchema(
  getLiveDownloadUnion,
  baseDynamicDownloadSchema,
  (known) => baseDynamicDownloadSchema.extend({ provider: unknownTag(known) }),
);
export const pdfSourceProviderSchema: z.ZodType<PdfSourceProviderConfig> = createTolerantProviderSchema(
  getLivePdfSourceUnion,
  baseDynamicPdfSourceSchema,
  (known) => baseDynamicPdfSourceSchema.extend({ provider: unknownTag(known) }),
);
export const fullTextProviderSchema: z.ZodType<FullTextProviderConfig> = createTolerantProviderSchema(
  getLiveFullTextUnion,
  baseDynamicFullTextSchema,
  (known) => baseDynamicFullTextSchema.extend({ provider: unknownTag(known) }),
);
export const databaseProviderSchema: z.ZodType<DatabaseProviderConfig> = createDynamicSchema(
  getSchemaRegistryVersion,
  (): z.ZodType<DatabaseProviderConfig> => {
    const opts = getLiveDatabaseUnion().options;
    const known = new Set(opts.map((o) => literalProviderOf(o)));
    const fallback = baseDynamicDatabaseSchema.extend({ provider: unknownTag(known) });
    const [first] = opts;
    if (first == null) return fallback;
    if (opts.length === 1) {
      return z.union([
        first.transform((val): DatabaseProviderConfig => baseDynamicDatabaseSchema.parse(val)),
        fallback,
      ]);
    }
    const disc = z.discriminatedUnion(
      "provider",
      opts as [z.ZodObject<z.ZodRawShape>, z.ZodObject<z.ZodRawShape>, ...z.ZodObject<z.ZodRawShape>[]],
    );
    return z.union([disc.transform((val): DatabaseProviderConfig => baseDynamicDatabaseSchema.parse(val)), fallback]);
  },
  onProviderSchemaInvalidate,
);

/** OCR config: all supported providers listed, disabled ones (enabled=false) auto-skipped */
export const ocrConfigSchema = z.object({
  providers: z.array(ocrProviderSchema),
  /** "fallback" = try providers in order; "race" = run all concurrently, first success wins */
  ocrMode: z.enum(["fallback", "race"]).default("fallback"),
});
export type OcrConfig = z.infer<typeof ocrConfigSchema>;

// --- Full-text Extraction Global Config ---
export const fullTextGlobalConfigSchema = z.object({
  enabled: z.boolean().default(true),
  fallbackToPdf: z.boolean().default(true),
});
export type FullTextGlobalConfig = z.infer<typeof fullTextGlobalConfigSchema>;

// --- Online Search ---
export const onlineSearchConfigSchema = z.object({
  maxResults: z.number().int().positive().default(20),
  overFetchMultiplier: z.number().min(1).default(2),
  /** Full texts an online search aims for from its relevance track; co-cited works come on top (11-10). */
  targetIngested: z.number().int().positive().default(5),
  initialConcurrency: z.number().int().positive().default(3),
  maxConcurrency: z.number().int().positive().default(6),
  stallThresholdMs: z.number().int().positive().default(15000),
  /** Number of top-ranked papers to pass to ingestion after reranker scoring */
  topCandidates: z.number().int().positive().default(10),
  /** PDF source acquisition strategy: "race" = tier-parallel first-win; "fallback" = serial cascade */
  acquisitionMode: z.enum(["fallback", "race"]).default("race"),
  pdfSourceProviders: z.array(pdfSourceProviderSchema).default([]),
  searchProviders: z.array(searchProviderSchema).min(1),
  downloadProviders: z
    .array(downloadProviderSchema)
    .min(1)
    .default([{ provider: "fetch" as const, enabled: true, timeoutMs: 30000 }]),
  fullTextProviders: z.array(fullTextProviderSchema).default([
    { provider: "elsevier_api" as const, enabled: true, apiKey: "", insttoken: "", timeoutMs: 30000 },
    { provider: "springer_api" as const, enabled: true, apiKey: "", timeoutMs: 30000 },
    { provider: "html_scraper" as const, enabled: true, timeoutMs: 30000 },
  ]),
  fullText: fullTextGlobalConfigSchema.default({ enabled: true, fallbackToPdf: true }),
  referenceProviders: z.array(referenceProviderSchema).default(DEFAULT_REFERENCE_PROVIDERS),
  databaseProviders: z.array(databaseProviderSchema).default([]),
});
export type OnlineSearchConfig = z.infer<typeof onlineSearchConfigSchema>;

// --- Journal Quality (metadata enrichment) ---
export const easyScholarConfigSchema = z.object({
  enabled: z.boolean().default(false),
  secretKey: z.string().default(""),
});
export type EasyScholarConfig = z.infer<typeof easyScholarConfigSchema>;

export const journalQualityConfigSchema = z.object({
  easyScholar: easyScholarConfigSchema.optional(),
  cacheTtlDays: z.number().int().positive().default(30),
  tierThresholds: z
    .object({
      tier1MinIf: z.number().default(10),
      tier2MinIf: z.number().default(5),
      tier3MinIf: z.number().default(2),
    })
    .default({ tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 }),
});
export type JournalQualityConfig = z.infer<typeof journalQualityConfigSchema>;
