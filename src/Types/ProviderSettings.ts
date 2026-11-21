/**
 * Settings schemas for the OCR, search, download, PDF-source, full-text and reference providers, online search and journal quality.
 * Each provider's schema is its whole description to the rest of the code: defaults for a new entry, `secret` and
 * `required` field metadata and a `title` (read by Lib/ProviderRouting/ProviderFields.ts), so no caller names a provider.
 */

import { z } from "zod";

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

export const ocrProviderSchema = z.discriminatedUnion("provider", [
  localDoclingProviderSchema,
  paddleOcrProviderSchema,
  mineruProviderSchema,
  glmOcrProviderSchema,
]);
export type OcrProviderConfig = z.infer<typeof ocrProviderSchema>;

/** OCR config: all supported providers listed, disabled ones (enabled=false) auto-skipped */
export const ocrConfigSchema = z.object({
  providers: z.array(ocrProviderSchema),
  /** "fallback" = try providers in order; "race" = run all concurrently, first success wins */
  ocrMode: z.enum(["fallback", "race"]).default("fallback"),
});
export type OcrConfig = z.infer<typeof ocrConfigSchema>;

// --- Search Providers (fan-out: all providers searched in parallel) ---
export const s2SearchProviderSchema = z
  .object({
    provider: z.literal("semantic_scholar"),
    enabled: z.boolean().default(true),
    /** Optional: keyless requests work on a shared rate limit. */
    apiKey: z.string().default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "Semantic Scholar" });

const optionalProxyUrlSchema = z.string().refine(
  (value) => {
    if (value.length === 0) return true;
    try {
      return ["http:", "https:", "socks4:", "socks5:"].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  },
  { message: "Proxy URL must use http, https, socks4, or socks5" },
);

export const s2InternalSearchProviderSchema = z
  .object({
    provider: z.literal("semantic_scholar_internal"),
    enabled: z.boolean().default(false),
    /** Optional dedicated route. May include proxy credentials, so callers should treat it as a secret. */
    proxyUrl: optionalProxyUrlSchema.default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(45000),
  })
  .meta({ title: "Semantic Scholar Internal (WAF)" });

export const crossrefSearchProviderSchema = z
  .object({
    provider: z.literal("crossref"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "CrossRef" });

export const openalexSearchProviderSchema = z
  .object({
    provider: z.literal("openalex"),
    enabled: z.boolean().default(true),
    /** Free personal key with its own daily budget; keyless requests share one budget per IP. */
    apiKey: z.string().default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "OpenAlex" });

export const arxivSearchProviderSchema = z
  .object({
    provider: z.literal("arxiv"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "arXiv" });

export const pubmedSearchProviderSchema = z
  .object({
    provider: z.literal("pubmed"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "PubMed" });

export const biorxivSearchProviderSchema = z
  .object({
    provider: z.literal("biorxiv"),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "bioRxiv" });

export const coreSearchProviderSchema = z
  .object({
    provider: z.literal("core"),
    enabled: z.boolean().default(true),
    /** Optional: keyless requests are rate-limited. */
    apiKey: z.string().default("").meta({ secret: true }),
    timeoutMs: z.number().int().positive().default(15000),
  })
  .meta({ title: "CORE" });

export const searchProviderSchema = z.discriminatedUnion("provider", [
  s2SearchProviderSchema,
  s2InternalSearchProviderSchema,
  crossrefSearchProviderSchema,
  openalexSearchProviderSchema,
  arxivSearchProviderSchema,
  pubmedSearchProviderSchema,
  biorxivSearchProviderSchema,
  coreSearchProviderSchema,
]);
export type SearchProviderConfig = z.infer<typeof searchProviderSchema>;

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

export const downloadProviderSchema = z.discriminatedUnion("provider", [
  extensionDownloadProviderSchema,
  fetchDownloadProviderSchema,
]);
export type DownloadProviderConfig = z.infer<typeof downloadProviderSchema>;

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
  .meta({ title: "Wiley TDM" });

export const oaDirectPdfSourceSchema = z
  .object({
    provider: z.literal("oa_direct"),
    enabled: z.boolean().default(true),
    skipHeadValidation: z.boolean().default(false),
  })
  .meta({ title: "OA Direct" });

export const pdfSourceProviderSchema = z.discriminatedUnion("provider", [
  oaDirectPdfSourceSchema,
  unpaywallPdfSourceSchema,
  scihubPdfSourceSchema,
  wileyTdmPdfSourceSchema,
]);
export type PdfSourceProviderConfig = z.infer<typeof pdfSourceProviderSchema>;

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
    /** @deprecated Retained for old presets; the retired browser renderer no longer uses this key. */
    capsolverApiKey: z
      .string()
      .default("")
      .meta({ description: "Deprecated; ignored by full-text acquisition.", secret: true }),
    /** @deprecated Retained for old presets; ignored even when true. Use the browser connector for PDF fallback. */
    browserFallback: z
      .boolean()
      .default(false)
      .describe("Deprecated; ignored. Patchright full-text fallback is retired."),
  })
  .meta({ title: "HTML Scraper" });

export const fullTextProviderSchema = z.discriminatedUnion("provider", [
  htmlScraperFullTextProviderSchema,
  elsevierFullTextProviderSchema,
  springerFullTextProviderSchema,
]);
export type FullTextProviderConfig = z.infer<typeof fullTextProviderSchema>;

// --- Reference Providers ---

/**
 * Where a paper's reference list comes from, tried in order: for a paper's references and for the
 * co-citation ranking path. A source uses the key set for it under the search sources.
 */
export const referenceProviderSchema = z.object({
  provider: z.enum(["openalex", "semantic_scholar", "semantic_scholar_internal", "crossref"]),
  enabled: z.boolean().default(true),
});
export type ReferenceProviderConfig = z.infer<typeof referenceProviderSchema>;
/**
 * OpenAlex first: fifty papers' reference lists a request, so a whole candidate pool takes a few. The
 * S2 website before the S2 API (user, 11-10): one request per paper, but it shows the lists the API
 * withholds for Science, Nature, ACS and others, so a pool's counts are fuller; its references carry
 * no DOI, which the API's do.
 */
export const DEFAULT_REFERENCE_PROVIDERS: ReferenceProviderConfig[] = [
  { provider: "openalex", enabled: true },
  { provider: "semantic_scholar_internal", enabled: true },
  { provider: "semantic_scholar", enabled: true },
  { provider: "crossref", enabled: true },
];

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
  /** Enable S2 recommendation expansion (seeds from top-cited search results). Default: false */
  s2Recommendations: z.boolean().default(false),
  pdfSourceProviders: z.array(pdfSourceProviderSchema).default([]),
  searchProviders: z.array(searchProviderSchema).min(1),
  downloadProviders: z
    .array(downloadProviderSchema)
    .min(1)
    .default([{ provider: "fetch" as const, enabled: true, timeoutMs: 30000 }]),
  fullTextProviders: z.array(fullTextProviderSchema).default([
    { provider: "elsevier_api" as const, enabled: true, apiKey: "", insttoken: "", timeoutMs: 30000 },
    { provider: "springer_api" as const, enabled: true, apiKey: "", timeoutMs: 30000 },
    { provider: "html_scraper" as const, enabled: true, timeoutMs: 30000, capsolverApiKey: "", browserFallback: false },
  ]),
  fullText: fullTextGlobalConfigSchema.default({ enabled: true, fallbackToPdf: true }),
  referenceProviders: z.array(referenceProviderSchema).default(DEFAULT_REFERENCE_PROVIDERS),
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
