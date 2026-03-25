import { z } from "zod";

// --- LLM Provider Connection (registry entry) ---
export const llmConnectionSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini", "vllm"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
});
export type LlmConnection = z.infer<typeof llmConnectionSchema>;

// --- LLM Model (registry entry) ---
export const llmModelSchema = z.object({
  connectionId: z.string().min(1), // ref to llmConnections key
  model: z.string().min(1),
  maxTokens: z.number().int().positive().default(4096),
  temperature: z.number().min(0).max(2).default(0.3),
});
export type LlmModel = z.infer<typeof llmModelSchema>;

// --- Resolved LLM config (used by business logic, derived from connection + model) ---
export const llmProviderSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  maxTokens: z.number().int().positive().default(4096),
  temperature: z.number().min(0).max(2).default(0.3),
});
export type LlmProvider = z.infer<typeof llmProviderSchema>;

// --- Embedding Model (registry entry) ---
export const embeddingModelSchema = z.object({
  connectionId: z.string().min(1),
  model: z.string().min(1),
  dimensions: z.number().int().positive().default(1024),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
  batchSize: z.number().int().positive().optional(),
  concurrency: z.number().int().positive().optional(),
});
export type EmbeddingModel = z.infer<typeof embeddingModelSchema>;

// --- Reranker Model (registry entry) ---
export const rerankerModelSchema = z.object({
  connectionId: z.string().min(1),
  model: z.string().min(1),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
});
export type RerankerModel = z.infer<typeof rerankerModelSchema>;

// --- Resolved Embedding config (runtime, connection + model merged) ---
// Note: gemini embedding API format is incompatible with OpenAI; not implemented in v1.
export const resolvedEmbeddingConfigSchema = z.object({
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
export type ResolvedEmbeddingConfig = z.infer<typeof resolvedEmbeddingConfigSchema>;

// --- Resolved Reranker config (runtime, connection + model + preset topN merged) ---
// Note: gemini has no public /v1/rerank endpoint; not implemented in v1.
export const resolvedRerankerConfigSchema = z.object({
  provider: z.enum(["vllm", "openai"]),
  baseUrl: z.string().url(),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  topN: z.number().int().positive().default(10),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
});
export type ResolvedRerankerConfig = z.infer<typeof resolvedRerankerConfigSchema>;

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
  llmSelectCount: z.number().int().positive().default(10),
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
  classifier: llmProviderSchema,
  answer: llmProviderSchema,
  deepResearch: deepResearchLlmSchema,
});
export type LlmRoles = z.infer<typeof llmRolesSchema>;

// --- LLM resolution: connection + model → resolved LlmProvider ---

export function resolveModel(
  modelId: string,
  connections: Record<string, LlmConnection>,
  models: Record<string, LlmModel>,
): LlmProvider {
  const model = models[modelId];
  if (model == null) throw new Error(`Unknown model: ${modelId}`);
  const conn = connections[model.connectionId];
  if (conn == null) throw new Error(`Unknown connection: ${model.connectionId}`);
  const { connectionId: _, ...modelFields } = model;
  return llmProviderSchema.parse({ ...conn, ...modelFields });
}

export function resolveAllRoles(
  roleAssignments: {
    planner: string;
    classifier: string;
    answer: string;
    deepResearch: { coordinator: string; researcher: string; evaluator: string; writer: string };
  },
  connections: Record<string, LlmConnection>,
  models: Record<string, LlmModel>,
): LlmRoles {
  const dr = roleAssignments.deepResearch;
  return {
    planner: resolveModel(roleAssignments.planner, connections, models),
    classifier: resolveModel(roleAssignments.classifier, connections, models),
    answer: resolveModel(roleAssignments.answer, connections, models),
    deepResearch: {
      coordinator: resolveModel(dr.coordinator, connections, models),
      researcher: resolveModel(dr.researcher, connections, models),
      evaluator: resolveModel(dr.evaluator, connections, models),
      writer: resolveModel(dr.writer, connections, models),
    },
  };
}

// --- Embedding & Reranker resolution: connection + model → resolved config ---

export function resolveEmbeddingModel(
  modelId: string,
  connections: Record<string, LlmConnection>,
  models: Record<string, EmbeddingModel>,
): ResolvedEmbeddingConfig {
  const model = models[modelId];
  if (model == null) throw new Error(`Unknown embedding model: ${modelId}`);
  const conn = connections[model.connectionId];
  if (conn == null) throw new Error(`Unknown connection for embedding: ${model.connectionId}`);
  const { connectionId: _, ...modelFields } = model;
  return resolvedEmbeddingConfigSchema.parse({ ...conn, ...modelFields });
}

export function resolveRerankerModel(
  modelId: string,
  topN: number,
  connections: Record<string, LlmConnection>,
  models: Record<string, RerankerModel>,
): ResolvedRerankerConfig {
  const model = models[modelId];
  if (model == null) throw new Error(`Unknown reranker model: ${modelId}`);
  const conn = connections[model.connectionId];
  if (conn == null) throw new Error(`Unknown connection for reranker: ${model.connectionId}`);
  const { connectionId: _, ...modelFields } = model;
  return resolvedRerankerConfigSchema.parse({ ...conn, ...modelFields, topN });
}

// --- Preset data schema (used by preset CRUD + route validation) ---

export const presetDataSchema = z.object({
  llm: z.object({
    planner: z.string().min(1),
    classifier: z.string().min(1),
    answer: z.string().min(1),
    deepResearch: z.object({
      coordinator: z.string().min(1),
      researcher: z.string().min(1),
      evaluator: z.string().min(1),
      writer: z.string().min(1),
    }),
  }),
  retrieval: z.object({ maxCandidates: z.number().int().positive() }),
  reranker: z.object({ modelId: z.string().min(1), topN: z.number().int().positive() }),
  embedding: z.object({ modelId: z.string().min(1) }),
  onlineSearch: z.object({
    maxResults: z.number().int().positive(),
    overFetchMultiplier: z.number().min(1),
    targetIngested: z.number().int().positive(),
    initialConcurrency: z.number().int().positive(),
    maxConcurrency: z.number().int().positive(),
    stallThresholdMs: z.number().int().positive(),
    llmSelectCount: z.number().int().positive(),
    searchProviders: z.array(z.string().min(1)),
    pdfSourceProviders: z.array(z.string().min(1)),
    downloadTimeoutOverrides: z.record(z.string(), z.number().int().positive()).default({}),
  }),
});
export type PresetData = z.infer<typeof presetDataSchema>;

// --- File schemas (used by init-time PresetLoader) ---

export const defaultsFileSchema = z.object({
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
  llmConnections: z.record(z.string(), llmConnectionSchema),
  llmModels: z.record(z.string(), llmModelSchema),
  embeddingModels: z.record(z.string(), embeddingModelSchema),
  rerankerModels: z.record(z.string(), rerankerModelSchema),
  ocr: z.object({ providers: z.array(ocrProviderSchema) }),
  search: z.record(z.string(), z.record(z.string(), z.unknown())),
  download: z.record(z.string(), z.object({ timeoutMs: z.number().int().positive() })),
  pdfSources: z.record(z.string(), z.record(z.string(), z.unknown())),
  fullText: z.array(fullTextProviderSchema).optional(),
});
export type ProvidersFile = z.infer<typeof providersFileSchema>;

// --- Route request body schemas (used by Settings routes) ---

/** POST /api/settings/providers body (= GET response shape, full round-trip) */
export const providerBodySchema = z.object({
  llmConnections: z.record(z.string(), llmConnectionSchema),
  llmModels: z.record(z.string(), llmModelSchema),
  embeddingModels: z.record(z.string(), embeddingModelSchema),
  rerankerModels: z.record(z.string(), rerankerModelSchema),
  ocr: z.array(ocrProviderSchema),
  searchProviders: z.array(searchProviderSchema),
  pdfSourceProviders: z.array(pdfSourceProviderSchema),
  downloadProviders: z.array(downloadProviderSchema),
  fullTextProviders: z.array(fullTextProviderSchema),
});
export type ProviderBody = z.infer<typeof providerBodySchema>;

/** POST /api/settings/globals body */
export const globalsBodySchema = z.object({
  retrieval: retrievalConfigSchema,
  reranker: z.object({ topN: z.number().int().positive() }),
  journalQuality: journalQualityConfigSchema,
  ocr: z.object({ ocrMode: z.enum(["fallback", "race"]) }),
  fullText: fullTextGlobalConfigSchema.optional(),
});
export type GlobalsBody = z.infer<typeof globalsBodySchema>;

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
  // LLM registries (for preset resolution)
  llmConnections: z.record(z.string(), llmConnectionSchema).default({}),
  llmModels: z.record(z.string(), llmModelSchema).default({}),
  embeddingModels: z.record(z.string(), embeddingModelSchema).default({}),
  rerankerModels: z.record(z.string(), rerankerModelSchema).default({}),

  // Resolved per-role configs (used by business logic)
  llm: llmRolesSchema,
  embedding: resolvedEmbeddingConfigSchema,
  reranker: resolvedRerankerConfigSchema,
  ocr: ocrConfigSchema,
  retrieval: retrievalConfigSchema,
  journalQuality: journalQualityConfigSchema.default({
    cacheTtlDays: 30,
    tierThresholds: { tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 },
  }),
  onlineSearch: onlineSearchConfigSchema,
});
export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;
