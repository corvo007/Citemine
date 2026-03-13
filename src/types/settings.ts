import { z } from "zod";

// --- LLM Provider ---
export const llmProviderSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  maxTokens: z.number().int().positive().default(4096),
  temperature: z.number().min(0).max(2).default(0.3),
});
export type LlmProvider = z.infer<typeof llmProviderSchema>;

// --- Embedding ---
export const embeddingConfigSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  model: z.string().min(1),
  dimensions: z.number().int().positive().default(1024),
});
export type EmbeddingConfig = z.infer<typeof embeddingConfigSchema>;

// --- Reranker ---
export const rerankerConfigSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  model: z.string().min(1),
  topN: z.number().int().positive().default(10),
});
export type RerankerConfig = z.infer<typeof rerankerConfigSchema>;

// --- OCR Provider (each provider is independently configured) ---
export const paddleOcrProviderSchema = z.object({
  provider: z.literal("paddleocr"),
  enabled: z.boolean().default(true),
  serviceUrl: z.string().url(),
  token: z.string().default(""),
});

export const mineruProviderSchema = z.object({
  provider: z.literal("mineru"),
  enabled: z.boolean().default(true),
  token: z.string().default(""),
  modelVersion: z.enum(["pipeline", "vlm"]).default("vlm"),
});

export const ocrProviderSchema = z.discriminatedUnion("provider", [paddleOcrProviderSchema, mineruProviderSchema]);
export type OcrProviderConfig = z.infer<typeof ocrProviderSchema>;

/** OCR config: all supported providers listed, disabled ones (enabled=false) auto-skipped */
export const ocrConfigSchema = z.object({
  providers: z.array(ocrProviderSchema),
  /** "fallback" = try providers in order; "race" = run all concurrently, first success wins */
  ocrMode: z.enum(["fallback", "race"]).default("fallback"),
});
export type OcrConfig = z.infer<typeof ocrConfigSchema>;

// --- Retrieval ---
export const retrievalConfigSchema = z.object({
  ftsWeight: z.number().positive().default(1.0),
  annWeight: z.number().positive().default(1.0),
  rrfK: z.number().int().positive().default(60),
  maxCandidates: z.number().int().positive().default(50),
});
export type RetrievalConfig = z.infer<typeof retrievalConfigSchema>;

// --- Search Providers (fan-out: all providers searched in parallel) ---
export const s2SearchProviderSchema = z.object({
  provider: z.literal("semantic_scholar"),
  enabled: z.boolean().default(true),
  apiKey: z.string().optional(),
});

export const crossrefSearchProviderSchema = z.object({
  provider: z.literal("crossref"),
  enabled: z.boolean().default(true),
});

export const openalexSearchProviderSchema = z.object({
  provider: z.literal("openalex"),
  enabled: z.boolean().default(true),
});

export const s2BrowserSearchProviderSchema = z.object({
  provider: z.literal("semantic_scholar_browser"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
});

export const arxivSearchProviderSchema = z.object({
  provider: z.literal("arxiv"),
  enabled: z.boolean().default(true),
});

export const pubmedSearchProviderSchema = z.object({
  provider: z.literal("pubmed"),
  enabled: z.boolean().default(true),
});

export const biorxivSearchProviderSchema = z.object({
  provider: z.literal("biorxiv"),
  enabled: z.boolean().default(true),
});

export const googleScholarSearchProviderSchema = z.object({
  provider: z.literal("google_scholar"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
});

export const searchProviderSchema = z.discriminatedUnion("provider", [
  s2SearchProviderSchema,
  s2BrowserSearchProviderSchema,
  crossrefSearchProviderSchema,
  openalexSearchProviderSchema,
  arxivSearchProviderSchema,
  pubmedSearchProviderSchema,
  biorxivSearchProviderSchema,
  googleScholarSearchProviderSchema,
]);
export type SearchProviderConfig = z.infer<typeof searchProviderSchema>;

// --- Download Providers (fallback chain: tried in order until one succeeds) ---
export const fetchDownloadProviderSchema = z.object({
  provider: z.literal("fetch"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
});

export const browserDownloadProviderSchema = z.object({
  provider: z.literal("browser"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(60000),
});

export const downloadProviderSchema = z.discriminatedUnion("provider", [
  fetchDownloadProviderSchema,
  browserDownloadProviderSchema,
]);
export type DownloadProviderConfig = z.infer<typeof downloadProviderSchema>;

// --- PDF Source Providers (fallback chain: tried in order until one succeeds) ---
export const scihubPdfSourceSchema = z.object({
  provider: z.literal("scihub"),
  enabled: z.boolean().default(true),
  mirror: z.string().url(),
});

export const unpaywallPdfSourceSchema = z.object({
  provider: z.literal("unpaywall"),
  enabled: z.boolean().default(true),
  email: z.string(),
});

export const pdfSourceProviderSchema = z.discriminatedUnion("provider", [
  scihubPdfSourceSchema,
  unpaywallPdfSourceSchema,
]);
export type PdfSourceProviderConfig = z.infer<typeof pdfSourceProviderSchema>;

// --- Online Search ---
export const onlineSearchConfigSchema = z.object({
  maxResults: z.number().int().positive().default(20),
  overFetchMultiplier: z.number().min(1).default(2),
  pdfSourceProviders: z.array(pdfSourceProviderSchema).default([]),
  searchProviders: z.array(searchProviderSchema).min(1),
  downloadProviders: z
    .array(downloadProviderSchema)
    .min(1)
    .default([{ provider: "fetch" as const, enabled: true, timeoutMs: 30000 }]),
});
export type OnlineSearchConfig = z.infer<typeof onlineSearchConfigSchema>;

// --- Journal Quality (metadata enrichment) ---
export const easyScholarConfigSchema = z.object({
  enabled: z.boolean().default(false),
  secretKey: z.string().min(1),
});
export type EasyScholarConfig = z.infer<typeof easyScholarConfigSchema>;

export const journalQualityConfigSchema = z.object({
  easyScholar: easyScholarConfigSchema.optional(),
  cacheTtlDays: z.number().int().positive().default(30),
});
export type JournalQualityConfig = z.infer<typeof journalQualityConfigSchema>;

// --- Per-role LLM config ---
const llmRolesSchema = z.object({
  planner: llmProviderSchema,
  classifier: llmProviderSchema,
  answer: llmProviderSchema,
});
export type LlmRoles = z.infer<typeof llmRolesSchema>;

// --- Full RuntimeSettings ---
export const runtimeSettingsSchema = z.object({
  llm: z.preprocess((val) => {
    // Migrate old flat LlmProvider → per-role format
    if (typeof val === "object" && val !== null && "provider" in val && !("planner" in val)) {
      return { planner: val, classifier: val, answer: val };
    }
    return val;
  }, llmRolesSchema),
  embedding: embeddingConfigSchema,
  reranker: rerankerConfigSchema,
  ocr: ocrConfigSchema,
  retrieval: retrievalConfigSchema,
  journalQuality: journalQualityConfigSchema.default({ cacheTtlDays: 30 }),
  onlineSearch: onlineSearchConfigSchema.default({
    maxResults: 20,
    overFetchMultiplier: 2,
    pdfSourceProviders: [
      { provider: "scihub" as const, enabled: true, mirror: "https://www.sci-hub.in" },
      { provider: "unpaywall" as const, enabled: true, email: "dev@example.com" },
    ],
    searchProviders: [
      { provider: "semantic_scholar", enabled: true },
      { provider: "openalex", enabled: true },
      { provider: "crossref", enabled: true },
      { provider: "arxiv", enabled: true },
      { provider: "pubmed", enabled: true },
      { provider: "biorxiv", enabled: true },
    ],
    downloadProviders: [
      { provider: "fetch", enabled: true, timeoutMs: 30000 },
      { provider: "browser", enabled: true, timeoutMs: 60000 },
    ],
  }),
});
export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;
