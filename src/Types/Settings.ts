import { z } from "zod";
import { BadRequestError } from "@/Lib/ApiError";

// ── LLM Provider Config (Cherry Studio style: connection + models in one entity) ──

export const llmModelEntrySchema = z.object({
  /** Backend-generated ID (e.g. "model_a1b2c3d4"). Omit when adding new — backend fills it. */
  id: z.string().default(""),
  /** User-facing display name (e.g. "Gemini Pro") */
  name: z.string().min(1),
  /** Model name sent in API requests (e.g. "特价gemini-3-pro") */
  model: z.string().min(1),
  /** Actual underlying model for capability lookup (e.g. "gemini-2.5-pro-preview"). If omitted, model is used. */
  baseModel: z.string().min(1).optional(),
  maxTokens: z.number().int().positive().default(4096),
  temperature: z.number().min(0).max(2).default(0.3),
});
export type LlmModelEntry = z.infer<typeof llmModelEntrySchema>;

export const llmProviderConfigSchema = z.object({
  /** Backend-generated ID (e.g. "prov_a1b2c3d4"). Omit when adding new — backend fills it. */
  id: z.string().default(""),
  /** User-facing display name (e.g. "我的中转站") */
  name: z.string().min(1),
  type: z.enum(["openai", "anthropic", "gemini"]),
  apiHost: z.string().url(),
  apiKey: z.string().default(""),
  enabled: z.boolean().default(true),
  models: z.array(llmModelEntrySchema).default([]),
});
export type LlmProviderConfig = z.infer<typeof llmProviderConfigSchema>;

// --- Resolved LLM config (used by business logic, flattened from provider + model) ---
export const llmProviderSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  /** Actual model name for capability lookup. Falls back to model if not set. */
  baseModel: z.string().min(1).optional(),
  maxTokens: z.number().int().positive().default(4096),
  temperature: z.number().min(0).max(2).default(0.3),
});
export type LlmProvider = z.infer<typeof llmProviderSchema>;

// ── Embedding config (self-contained, no connectionId) ──

export const embeddingConfigSchema = z.object({
  provider: z.enum(["openai", "vllm"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  dimensions: z.number().int().positive().default(1024),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
  batchSize: z.number().int().positive().optional(),
  concurrency: z.number().int().positive().optional(),
});
export type EmbeddingConfig = z.infer<typeof embeddingConfigSchema>;

// ── Reranker config (self-contained, no connectionId) ──

export const rerankerConfigSchema = z.object({
  provider: z.enum(["vllm", "openai"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  topN: z.number().int().positive().default(10),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
});
export type RerankerConfig = z.infer<typeof rerankerConfigSchema>;

// --- OCR Provider (each provider is independently configured) ---
export const paddleOcrProviderSchema = z.object({
  provider: z.literal("paddleocr"),
  enabled: z.boolean().default(true),
  serviceUrl: z.string().url(),
  token: z.string().default(""),
  timeoutMs: z.number().int().positive().default(30000),
});

export const mineruProviderSchema = z.object({
  provider: z.literal("mineru"),
  enabled: z.boolean().default(true),
  token: z.string().default(""),
  modelVersion: z.enum(["pipeline", "vlm"]).default("vlm"),
  apiUrl: z.string().url().default("https://mineru.net/api/v4"),
  timeoutMs: z.number().int().positive().default(180000),
});

export const glmOcrProviderSchema = z.object({
  provider: z.literal("glm_ocr"),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(""),
  timeoutMs: z.number().int().positive().default(60000),
});

export const localDoclingProviderSchema = z.object({
  provider: z.literal("local_docling"),
  enabled: z.boolean().default(true),
  confidenceThreshold: z.number().default(0.25),
  enableTableRecognition: z.boolean().default(true),
  /** Table structure recognizer: "slanet" (7MB, fast) or "tatr" (113MB, better accuracy) */
  tableRecognizer: z.enum(["slanet", "tatr"]).default("slanet"),
});

export const ocrProviderSchema = z.discriminatedUnion("provider", [
  paddleOcrProviderSchema,
  mineruProviderSchema,
  glmOcrProviderSchema,
  localDoclingProviderSchema,
]);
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
  /** Skip image extraction and visual embedding entirely. Saves time + API calls.
   *  Also auto-skipped when the embedding model doesn't support multimodal input. */
  skipImages: z.boolean().default(false),
});
export type RetrievalConfig = z.infer<typeof retrievalConfigSchema>;

// --- Search Providers (fan-out: all providers searched in parallel) ---
export const s2SearchProviderSchema = z.object({
  provider: z.literal("semantic_scholar"),
  enabled: z.boolean().default(true),
  apiKey: z.string().optional(),
  timeoutMs: z.number().int().positive().default(15000),
});

export const crossrefSearchProviderSchema = z.object({
  provider: z.literal("crossref"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(15000),
});

export const openalexSearchProviderSchema = z.object({
  provider: z.literal("openalex"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(15000),
});

export const s2BrowserSearchProviderSchema = z.object({
  provider: z.literal("semantic_scholar_browser"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
});

export const arxivSearchProviderSchema = z.object({
  provider: z.literal("arxiv"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(15000),
});

export const arxivBrowserSearchProviderSchema = z.object({
  provider: z.literal("arxiv_browser"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
});

export const pubmedSearchProviderSchema = z.object({
  provider: z.literal("pubmed"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(15000),
});

export const biorxivSearchProviderSchema = z.object({
  provider: z.literal("biorxiv"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(15000),
});

export const googleScholarSearchProviderSchema = z.object({
  provider: z.literal("google_scholar"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
});

export const coreSearchProviderSchema = z.object({
  provider: z.literal("core"),
  enabled: z.boolean().default(true),
  apiKey: z.string().optional(),
  timeoutMs: z.number().int().positive().default(15000),
});

export const searchProviderSchema = z.discriminatedUnion("provider", [
  s2SearchProviderSchema,
  s2BrowserSearchProviderSchema,
  crossrefSearchProviderSchema,
  openalexSearchProviderSchema,
  arxivSearchProviderSchema,
  arxivBrowserSearchProviderSchema,
  pubmedSearchProviderSchema,
  biorxivSearchProviderSchema,
  googleScholarSearchProviderSchema,
  coreSearchProviderSchema,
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
  timeoutMs: z.number().int().positive().default(10000),
  /** Skip HEAD validation before download (default: false) */
  skipHeadValidation: z.boolean().default(false),
});

export const unpaywallPdfSourceSchema = z.object({
  provider: z.literal("unpaywall"),
  enabled: z.boolean().default(true),
  email: z.string().min(1),
  timeoutMs: z.number().int().positive().default(10000),
  /** Skip HEAD: url_for_pdf is pre-verified; HEAD fails on Cloudflare-protected sites (MDPI, OUP) */
  skipHeadValidation: z.boolean().default(true),
});

export const wileyTdmPdfSourceSchema = z.object({
  provider: z.literal("wiley_tdm"),
  enabled: z.boolean().default(true),
  token: z.string().default(""),
  timeoutMs: z.number().int().positive().default(30000),
  /** Skip HEAD: signed/temporary URLs, HEAD would consume the one-time signature */
  skipHeadValidation: z.boolean().default(true),
});

export const pdfSourceProviderSchema = z.discriminatedUnion("provider", [
  scihubPdfSourceSchema,
  unpaywallPdfSourceSchema,
  wileyTdmPdfSourceSchema,
]);
export type PdfSourceProviderConfig = z.infer<typeof pdfSourceProviderSchema>;

// --- Full-text Extraction Providers ---

export const elsevierFullTextProviderSchema = z.object({
  provider: z.literal("elsevier_api"),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(""),
  insttoken: z.string().default(""),
  timeoutMs: z.number().int().positive().default(30000),
});

export const springerFullTextProviderSchema = z.object({
  provider: z.literal("springer_api"),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(""),
  timeoutMs: z.number().int().positive().default(30000),
});

export const htmlScraperFullTextProviderSchema = z.object({
  provider: z.literal("html_scraper"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
  capsolverApiKey: z.string().default(""),
});

export const fullTextProviderSchema = z.discriminatedUnion("provider", [
  elsevierFullTextProviderSchema,
  springerFullTextProviderSchema,
  htmlScraperFullTextProviderSchema,
]);
export type FullTextProviderConfig = z.infer<typeof fullTextProviderSchema>;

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
  targetIngested: z.number().int().positive().default(5),
  initialConcurrency: z.number().int().positive().default(3),
  maxConcurrency: z.number().int().positive().default(6),
  stallThresholdMs: z.number().int().positive().default(15000),
  /** Number of top-ranked papers to pass to ingestion after reranker scoring */
  topCandidates: z.number().int().positive().default(10),
  pdfSourceProviders: z.array(pdfSourceProviderSchema).default([]),
  searchProviders: z.array(searchProviderSchema).min(1),
  downloadProviders: z
    .array(downloadProviderSchema)
    .min(1)
    .default([{ provider: "fetch" as const, enabled: true, timeoutMs: 30000 }]),
  fullTextProviders: z.array(fullTextProviderSchema).default([
    { provider: "elsevier_api" as const, enabled: true, apiKey: "", insttoken: "", timeoutMs: 30000 },
    { provider: "springer_api" as const, enabled: true, apiKey: "", timeoutMs: 30000 },
    { provider: "html_scraper" as const, enabled: true, timeoutMs: 30000, capsolverApiKey: "" },
  ]),
  fullText: fullTextGlobalConfigSchema.default({ enabled: true, fallbackToPdf: true }),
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

// --- Per-role LLM config ---
const deepResearchLlmSchema = z.object({
  coordinator: llmProviderSchema,
  researcher: llmProviderSchema,
  evaluator: llmProviderSchema,
  writer: llmProviderSchema,
});
export type DeepResearchLlm = z.infer<typeof deepResearchLlmSchema>;

const llmRolesSchema = z.object({
  planner: llmProviderSchema,
  answer: llmProviderSchema,
  /** Cheap/fast model for context compression summarization (e.g. flash-lite) */
  summarizer: llmProviderSchema,
  deepResearch: deepResearchLlmSchema,
});
export type LlmRoles = z.infer<typeof llmRolesSchema>;

// --- LLM resolution: find model in Provider[] → flatten to LlmProvider ---

/** Find a model entry across all providers by model entry ID */
export function findModelEntry(
  providers: LlmProviderConfig[],
  modelId: string,
): { provider: LlmProviderConfig; model: LlmModelEntry } {
  for (const prov of providers) {
    const model = prov.models.find((m) => m.id === modelId);
    if (model != null) return { provider: prov, model };
  }
  const available = providers
    .filter((p) => p.enabled !== false)
    .flatMap((p) => p.models.map((m) => `${p.name}/${m.model} (id: ${m.id})`));
  throw new BadRequestError(
    `Unknown model: "${modelId}". Available models: ${available.join(", ") || "(none — no enabled providers)"}`,
  );
}

/** Resolve a model ID to a flat LlmProvider config for business logic */
export function resolveModel(providers: LlmProviderConfig[], modelId: string): LlmProvider {
  const { provider, model } = findModelEntry(providers, modelId);
  return llmProviderSchema.parse({
    provider: provider.type,
    baseUrl: provider.apiHost,
    apiKey: provider.apiKey,
    model: model.model,
    baseModel: model.baseModel,
    maxTokens: model.maxTokens,
    temperature: model.temperature,
  });
}

export function resolveAllRoles(
  roleAssignments: {
    planner: string;
    answer: string;
    summarizer: string;
    deepResearch: { coordinator: string; researcher: string; evaluator: string; writer: string };
  },
  providers: LlmProviderConfig[],
): LlmRoles {
  const dr = roleAssignments.deepResearch;
  return {
    planner: resolveModel(providers, roleAssignments.planner),
    answer: resolveModel(providers, roleAssignments.answer),
    summarizer: resolveModel(providers, roleAssignments.summarizer),
    deepResearch: {
      coordinator: resolveModel(providers, dr.coordinator),
      researcher: resolveModel(providers, dr.researcher),
      evaluator: resolveModel(providers, dr.evaluator),
      writer: resolveModel(providers, dr.writer),
    },
  };
}

// --- Preset data schema (role → modelId mapping + tuning params) ---

export const presetDataSchema = z.object({
  llm: z.object({
    planner: z.string().min(1),
    answer: z.string().min(1),
    summarizer: z.string().min(1),
    deepResearch: z.object({
      coordinator: z.string().min(1),
      researcher: z.string().min(1),
      evaluator: z.string().min(1),
      writer: z.string().min(1),
    }),
  }),
  retrieval: z.object({ maxCandidates: z.number().int().positive() }),
  onlineSearch: z.object({
    maxResults: z.number().int().positive(),
    overFetchMultiplier: z.number().min(1),
    targetIngested: z.number().int().positive(),
    initialConcurrency: z.number().int().positive(),
    maxConcurrency: z.number().int().positive(),
    stallThresholdMs: z.number().int().positive(),
    topCandidates: z.number().int().positive(),
  }),
});
export type PresetData = z.infer<typeof presetDataSchema>;

// --- File schemas (used by init-time PresetLoader) ---

export const defaultsFileSchema = z.object({
  /** Contact email for API polite pools (CrossRef, OpenAlex). Required for production use. */
  contactEmail: z.string().default(""),
  retrieval: z.object({
    ftsWeight: z.number().positive(),
    annWeight: z.number().positive(),
    rrfK: z.number().int().positive(),
  }),
  journalQuality: journalQualityConfigSchema,
  ocr: z.object({ ocrMode: z.enum(["fallback", "race"]) }),
  fullText: fullTextGlobalConfigSchema.optional(),
});
export type DefaultsFile = z.infer<typeof defaultsFileSchema>;

export const providersFileSchema = z.object({
  /** LLM providers (connection + embedded models) */
  llmProviders: z.array(llmProviderConfigSchema),
  embedding: embeddingConfigSchema,
  reranker: rerankerConfigSchema,
  ocr: z.object({ providers: z.array(ocrProviderSchema) }),
  search: z.array(searchProviderSchema),
  download: z.array(downloadProviderSchema),
  pdfSources: z.array(pdfSourceProviderSchema),
  fullText: z.array(fullTextProviderSchema).optional(),
});
export type ProvidersFile = z.infer<typeof providersFileSchema>;

// --- Per-page POST body schemas (Settings routes) ---

/** POST /api/settings/providers — LLM provider list (full replacement) */
export const llmProvidersBodySchema = z.array(llmProviderConfigSchema);

/** POST /api/settings/embedding */
export const embeddingBodySchema = embeddingConfigSchema;

/** POST /api/settings/reranker */
export const rerankerBodySchema = rerankerConfigSchema;

/** POST /api/settings/search */
export const searchBodySchema = z.object({
  searchProviders: z.array(searchProviderSchema),
  pdfSourceProviders: z.array(pdfSourceProviderSchema),
  downloadProviders: z.array(downloadProviderSchema),
  fullTextProviders: z.array(fullTextProviderSchema),
  fullText: fullTextGlobalConfigSchema,
  /** Online search global params (optional — omit to keep current values) */
  maxResults: z.number().int().positive().optional(),
  overFetchMultiplier: z.number().min(1).optional(),
  targetIngested: z.number().int().positive().optional(),
  initialConcurrency: z.number().int().positive().optional(),
  maxConcurrency: z.number().int().positive().optional(),
  stallThresholdMs: z.number().int().positive().optional(),
  topCandidates: z.number().int().positive().optional(),
});
export type SearchBody = z.infer<typeof searchBodySchema>;

/** POST /api/settings/retrieval */
export const retrievalBodySchema = z.object({
  retrieval: retrievalConfigSchema,
  journalQuality: journalQualityConfigSchema,
  /** Contact email for CrossRef/OpenAlex polite pools (optional — omit to keep current) */
  contactEmail: z.string().optional(),
});
export type RetrievalBody = z.infer<typeof retrievalBodySchema>;

/** POST /api/settings/ocr */
export const ocrBodySchema = ocrConfigSchema;

// ── Required credentials per provider ──────────────────────
// Maps provider name → fields that must be non-empty for the provider to function.
// Used by validateProviderCredentials() to auto-disable misconfigured providers.

export const requiredCredentials: Record<string, readonly string[]> = {
  // LLM
  openai: ["apiKey"],
  anthropic: ["apiKey"],
  gemini: ["apiKey"],
  // OCR
  paddleocr: ["token"],
  mineru: ["token"],
  glm_ocr: ["apiKey"],
  local_docling: [], // no credentials needed
  // Search
  semantic_scholar: [], // apiKey optional (works without, just rate-limited)
  semantic_scholar_browser: [],
  crossref: [],
  openalex: [],
  arxiv: [],
  arxiv_browser: [],
  pubmed: [],
  biorxiv: [],
  google_scholar: [],
  core: [], // apiKey optional
  // PDF sources
  scihub: ["mirror"],
  unpaywall: ["email"],
  wiley_tdm: ["token"],
  // Full-text
  elsevier_api: ["apiKey"],
  springer_api: ["apiKey"],
  html_scraper: [],
  // Download
  fetch: [],
  browser: [],
};

/** POST /api/settings/presets body (action-based CRUD) */
export const presetActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("get"), name: z.string().min(1) }),
  z.object({ action: z.literal("apply"), name: z.string().min(1), data: presetDataSchema }),
  z.object({ action: z.literal("save"), name: z.string().min(1), data: presetDataSchema }),
  z.object({ action: z.literal("delete"), name: z.string().min(1) }),
]);
export type PresetAction = z.infer<typeof presetActionSchema>;

// --- Full RuntimeSettings ---
export const runtimeSettingsSchema = z.object({
  /** Contact email for API polite pools (CrossRef, OpenAlex) */
  contactEmail: z.string().default(""),

  // LLM providers (config source, for preset resolution)
  llmProviders: z.array(llmProviderConfigSchema).default([]),

  // Resolved per-role configs (used by business logic)
  llm: llmRolesSchema,
  embedding: embeddingConfigSchema,
  reranker: rerankerConfigSchema,
  ocr: ocrConfigSchema,
  retrieval: retrievalConfigSchema,
  journalQuality: journalQualityConfigSchema.default({
    cacheTtlDays: 30,
    tierThresholds: { tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 },
  }),
  onlineSearch: onlineSearchConfigSchema,
});
export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;
