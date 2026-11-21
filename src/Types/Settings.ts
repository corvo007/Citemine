import { zoteroConfigSchema } from "@/Types/Zotero";
export type { ZoteroConfig } from "@/Types/Zotero";
import { z } from "zod";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { deepResearchConfigSchema } from "@/Types/DeepResearch";
import { presetNameSchema } from "@/Types/Preset";

/** A service address: http(s) only — `new URL` also parses "localhost:8000" (scheme "localhost:") and ftp://. */
const httpUrlSchema = z.url({ protocol: /^https?$/, error: "Use an http:// or https:// address" });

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
  /** Omitted generation parameters are left to the service. */
  maxTokens: z.number().int().positive().optional(),
  temperature: z.number().min(0).max(2).optional(),
  /**
   * Hybrid-thinking switch for OpenAI-compatible endpoints: "enabled" / "disabled" send `thinking: { type }`,
   * "provider" or absent sends nothing (the model's own default), for every role.
   */
  thinking: z.enum(["enabled", "disabled", "provider"]).optional(),
});
export type LlmModelEntry = z.infer<typeof llmModelEntrySchema>;

export const llmProviderConfigSchema = z.object({
  /** Backend-generated ID (e.g. "prov_a1b2c3d4"). Omit when adding new — backend fills it. */
  id: z.string().default(""),
  /** User-facing display name (e.g. "我的中转站") */
  name: z.string().min(1),
  type: z.enum(["openai", "anthropic", "gemini"]),
  apiHost: httpUrlSchema,
  apiKey: z.string().default(""),
  enabled: z.boolean().default(true),
  models: z.array(llmModelEntrySchema).default([]),
});
export type LlmProviderConfig = z.infer<typeof llmProviderConfigSchema>;

// --- Resolved LLM config (used by business logic, flattened from provider + model) ---
export const llmProviderSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini"]),
  /** Configured service name retained for diagnostics; the adapter type alone cannot identify a relay. */
  providerName: z.string().optional(),
  /** Resolved from llmProviderConfigSchema.apiHost; "" only valid in DEFAULT_STORED_SETTINGS until a provider is configured. Preflight blocks queries while empty. */
  baseUrl: httpUrlSchema.or(z.literal("")),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  /** Actual model name for capability lookup. Falls back to model if not set. */
  baseModel: z.string().min(1).optional(),
  maxTokens: z.number().int().positive().optional(),
  temperature: z.number().min(0).max(2).optional(),
  /** The model entry's choice; absent or "provider" leaves thinking to the service. */
  thinking: z.enum(["enabled", "disabled", "provider"]).optional(),
});
export type LlmProvider = z.infer<typeof llmProviderSchema>;

// ── Embedding config (self-contained, no connectionId) ──

export const embeddingConfigSchema = z.object({
  provider: z.enum(["openai", "vllm", "siliconflow"]),
  /** "" only valid in DEFAULT_STORED_SETTINGS until configured; Preflight blocks queries while empty. */
  baseUrl: httpUrlSchema.or(z.literal("")),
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
  provider: z.enum(["vllm", "openai", "siliconflow"]),
  /** "" only valid in DEFAULT_STORED_SETTINGS until configured; Preflight blocks queries while empty. */
  baseUrl: httpUrlSchema.or(z.literal("")),
  apiKey: z.string().default(""),
  model: z.string().min(1),
  topN: z.number().int().positive().default(10),
  maxInputChars: z.number().int().positive().default(4000),
  timeoutMs: z.number().int().positive().default(30000),
  instruction: z.string().optional(),
});
export type RerankerConfig = z.infer<typeof rerankerConfigSchema>;

// --- OCR Provider (each provider is independently configured) ---
export const paddleOcrProviderSchema = z.object({
  provider: z.literal("paddleocr"),
  enabled: z.boolean().default(true),
  /** AI Studio access token (aistudio.baidu.com/account/accessToken): the async jobs API takes any account's token. */
  token: z.string().default(""),
  // The whole job, upload to result: 7–8-page papers took 40–617 s in the AI Studio queue (11-10).
  timeoutMs: z.number().int().positive().default(900000),
});

export const mineruProviderSchema = z.object({
  provider: z.literal("mineru"),
  enabled: z.boolean().default(true),
  token: z.string().default(""),
  modelVersion: z.enum(["pipeline", "vlm"]).default("vlm"),
  apiUrl: httpUrlSchema.default("https://mineru.net/api/v4"),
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
  skipImages: z.boolean().default(false),
  minRerankScore: z.number().min(0).max(1).default(0.05),
  /**
   * How many listed passages, from the top, a quick-search answer reads; a cited paper's passages come
   * too; when passages and abstracts come to fewer, tail abstracts fill it. 60 since 11-15 (user): seven in
   * ten direct passages below rank 30 sit in ranks 31-60 (docs/reports/2026-11-15-judge-gated-decisions-review.md U1).
   */
  answerPassages: z.number().int().positive().default(60),
  /**
   * Judge batches (five passages each) in flight at once. The judge runs beside the answer, so a slow or
   * rate-limited provider only delays the notes (docs/research/2026-11-09-llm-provider-concurrency.md).
   */
  judgeConcurrency: z.number().int().positive().default(8),
  /** Body words (Unicode word segments) required before a document is indexed; shorter ones keep metadata only. 0 disables. */
  minArticleWords: z.number().int().nonnegative().default(1000),
});
export type RetrievalConfig = z.infer<typeof retrievalConfigSchema>;

// --- Search Providers (fan-out: all providers searched in parallel) ---
export const s2SearchProviderSchema = z.object({
  provider: z.literal("semantic_scholar"),
  enabled: z.boolean().default(true),
  apiKey: z.string().optional(),
  timeoutMs: z.number().int().positive().default(15000),
});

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

export const s2InternalSearchProviderSchema = z.object({
  provider: z.literal("semantic_scholar_internal"),
  enabled: z.boolean().default(false),
  /** Optional dedicated route. May include proxy credentials, so callers should treat it as a secret. */
  proxyUrl: optionalProxyUrlSchema.default(""),
  timeoutMs: z.number().int().positive().default(45000),
});

export const crossrefSearchProviderSchema = z.object({
  provider: z.literal("crossref"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(15000),
});

export const openalexSearchProviderSchema = z.object({
  provider: z.literal("openalex"),
  enabled: z.boolean().default(true),
  /** Free personal key with its own daily budget; keyless requests share one budget per IP. */
  apiKey: z.string().default(""),
  timeoutMs: z.number().int().positive().default(15000),
});

export const arxivSearchProviderSchema = z.object({
  provider: z.literal("arxiv"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(15000),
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

export const coreSearchProviderSchema = z.object({
  provider: z.literal("core"),
  enabled: z.boolean().default(true),
  apiKey: z.string().optional(),
  timeoutMs: z.number().int().positive().default(15000),
});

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
export const fetchDownloadProviderSchema = z.object({
  provider: z.literal("fetch"),
  enabled: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(30000),
});

export const extensionDownloadProviderSchema = z.object({
  provider: z.literal("browser_extension"),
  enabled: z.boolean().default(true),
  /** One paper's run in the browser, counted from when the extension picks it up. */
  timeoutMs: z.number().int().positive().default(45000),
});

export const downloadProviderSchema = z.discriminatedUnion("provider", [
  fetchDownloadProviderSchema,
  extensionDownloadProviderSchema,
]);
export type DownloadProviderConfig = z.infer<typeof downloadProviderSchema>;

// --- PDF Source Providers (fallback chain: tried in order until one succeeds) ---
export const scihubPdfSourceSchema = z.object({
  provider: z.literal("scihub"),
  enabled: z.boolean().default(true),
  mirror: httpUrlSchema,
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

export const oaDirectPdfSourceSchema = z.object({
  provider: z.literal("oa_direct"),
  enabled: z.boolean().default(true),
  skipHeadValidation: z.boolean().default(false),
});

export const pdfSourceProviderSchema = z.discriminatedUnion("provider", [
  scihubPdfSourceSchema,
  unpaywallPdfSourceSchema,
  wileyTdmPdfSourceSchema,
  oaDirectPdfSourceSchema,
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
  /** @deprecated Retained for old presets; the retired browser renderer no longer uses this key. */
  capsolverApiKey: z.string().default("").describe("Deprecated; ignored by full-text acquisition."),
  /** @deprecated Retained for old presets; ignored even when true. Use the browser connector for PDF fallback. */
  browserFallback: z
    .boolean()
    .default(false)
    .describe("Deprecated; ignored. Patchright full-text fallback is retired."),
});

export const fullTextProviderSchema = z.discriminatedUnion("provider", [
  elsevierFullTextProviderSchema,
  springerFullTextProviderSchema,
  htmlScraperFullTextProviderSchema,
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

// --- Per-role LLM config (resolved at runtime, never persisted) ---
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
  /**
   * Judges the listed passages (direct / partial / none, with explanation and quote), shown on each
   * passage; the answer does not wait for it. Absent when no model is chosen: passages come without
   * explanations.
   */
  judge: llmProviderSchema.optional(),
  /** Absent when no model is chosen: Deep Research and follow-up agent loops skip context compaction. */
  summarizer: llmProviderSchema.optional(),
  deepResearch: deepResearchLlmSchema,
});
export type LlmRoles = z.infer<typeof llmRolesSchema>;

// --- Role assignments (persisted — model entry IDs only; "" = no model chosen) ---
const drRoleAssignmentsSchema = z.object({
  coordinator: z.string().default(""),
  researcher: z.string().default(""),
  evaluator: z.string().default(""),
  writer: z.string().default(""),
});

export const llmRoleAssignmentsSchema = z.object({
  planner: z.string().default(""),
  answer: z.string().default(""),
  judge: z.string().default(""),
  summarizer: z.string().default(""),
  deepResearch: drRoleAssignmentsSchema.default({
    coordinator: "",
    researcher: "",
    evaluator: "",
    writer: "",
  }),
});
export type LlmRoleAssignments = z.infer<typeof llmRoleAssignmentsSchema>;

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
    providerName: provider.name,
    baseUrl: provider.apiHost,
    apiKey: provider.apiKey,
    model: model.model,
    baseModel: model.baseModel,
    maxTokens: model.maxTokens,
    temperature: model.temperature,
    thinking: model.thinking,
  });
}

const PLACEHOLDER_LLM: LlmProvider = {
  provider: "openai",
  baseUrl: "",
  apiKey: "",
  model: "unconfigured",
};

/**
 * Each role's model, chosen per role: nothing falls back to another role's model, and a disabled
 * service's models are not used. A required role with no usable model resolves to a placeholder that
 * the preflight refuses; the optional judge and summarizer are left out.
 */
export function resolveAllRoles(assignments: LlmRoleAssignments, providers: LlmProviderConfig[]): LlmRoles {
  const usable = (modelId: string) =>
    modelId.length > 0 && findModelEntry(providers, modelId).provider.enabled !== false;
  const tryResolve = (modelId: string): LlmProvider =>
    usable(modelId) ? resolveModel(providers, modelId) : PLACEHOLDER_LLM;
  const dr = assignments.deepResearch;
  const result: LlmRoles = {
    planner: tryResolve(assignments.planner),
    answer: tryResolve(assignments.answer),
    ...(usable(assignments.judge) ? { judge: tryResolve(assignments.judge) } : {}),
    ...(usable(assignments.summarizer) ? { summarizer: tryResolve(assignments.summarizer) } : {}),
    deepResearch: {
      coordinator: tryResolve(dr.coordinator),
      researcher: tryResolve(dr.researcher),
      evaluator: tryResolve(dr.evaluator),
      writer: tryResolve(dr.writer),
    },
  };

  return llmRolesSchema.parse(result);
}

/**
 * Role assignments with every model id that no provider offers any more reset to unset, so the
 * preflight reports the missing configuration instead of a request failing on a vanished model.
 */
export function pruneRoleAssignments(
  assignments: LlmRoleAssignments,
  knownModelIds: ReadonlySet<string>,
): LlmRoleAssignments {
  const keep = (modelId: string) => (modelId.length > 0 && !knownModelIds.has(modelId) ? "" : modelId);
  return llmRoleAssignmentsSchema.parse({
    planner: keep(assignments.planner),
    answer: keep(assignments.answer),
    judge: keep(assignments.judge),
    summarizer: keep(assignments.summarizer),
    deepResearch: {
      coordinator: keep(assignments.deepResearch.coordinator),
      researcher: keep(assignments.deepResearch.researcher),
      evaluator: keep(assignments.deepResearch.evaluator),
      writer: keep(assignments.deepResearch.writer),
    },
  });
}

// --- Per-page POST body schemas (Settings routes) ---

/** POST /api/settings/providers — LLM provider list (full replacement) */
export const llmProvidersBodySchema = z.array(llmProviderConfigSchema);

/** POST /api/settings/embedding */
export const embeddingBodySchema = embeddingConfigSchema;

/** POST /api/settings/reranker */
export const rerankerBodySchema = rerankerConfigSchema;

/**
 * POST /api/settings/search — the Online search section: sources, acquisition, and what online lookups
 * send or attach (contact email for the CrossRef/OpenAlex polite pools, journal quality for candidates).
 */
export const searchBodySchema = z.object({
  searchProviders: z.array(searchProviderSchema),
  pdfSourceProviders: z.array(pdfSourceProviderSchema),
  downloadProviders: z.array(downloadProviderSchema),
  fullTextProviders: z.array(fullTextProviderSchema),
  fullText: fullTextGlobalConfigSchema,
  referenceProviders: z.array(referenceProviderSchema),
  /** Online search global params (optional — omit to keep current values) */
  maxResults: z.number().int().positive().optional(),
  overFetchMultiplier: z.number().min(1).optional(),
  targetIngested: z.number().int().positive().optional(),
  initialConcurrency: z.number().int().positive().optional(),
  maxConcurrency: z.number().int().positive().optional(),
  stallThresholdMs: z.number().int().positive().optional(),
  topCandidates: z.number().int().positive().optional(),
  acquisitionMode: z.enum(["fallback", "race"]).optional(),
  s2Recommendations: z.boolean().optional(),
  /** Omit to keep the current value. */
  contactEmail: z.string().email("Invalid email format").or(z.literal("")).optional(),
  journalQuality: journalQualityConfigSchema.optional(),
});
export type SearchBody = z.infer<typeof searchBodySchema>;

/** POST /api/settings/retrieval — the Local recall section: fusion weights and candidate limits. */
export const retrievalBodySchema = z.object({
  retrieval: retrievalConfigSchema.pick({
    ftsWeight: true,
    annWeight: true,
    rrfK: true,
    maxCandidates: true,
    minRerankScore: true,
    answerPassages: true,
    judgeConcurrency: true,
  }),
});
export type RetrievalBody = z.infer<typeof retrievalBodySchema>;

/**
 * POST /api/settings/ingestion — the Ingestion & extraction section: OCR, plus the indexing threshold and
 * image skipping that are stored under `retrieval` but apply to every ingestion path.
 */
export const ingestionBodySchema = z.object({
  ocr: ocrConfigSchema,
  minArticleWords: retrievalConfigSchema.shape.minArticleWords,
  skipImages: retrievalConfigSchema.shape.skipImages,
});
export type IngestionBody = z.infer<typeof ingestionBodySchema>;

/** POST /api/settings/llm — role assignments (model entry IDs) */
export const llmBodySchema = llmRoleAssignmentsSchema;

/** POST /api/settings/deepResearch — DR step/round limits */
export const deepResearchBodySchema = deepResearchConfigSchema;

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
  semantic_scholar_internal: [],
  crossref: [],
  openalex: [],
  arxiv: [],
  pubmed: [],
  biorxiv: [],
  core: [], // apiKey optional
  // PDF sources
  scihub: ["mirror"],
  unpaywall: ["email"],
  wiley_tdm: ["token"],
  oa_direct: [],
  // Full-text
  elsevier_api: ["apiKey"],
  springer_api: ["apiKey"],
  html_scraper: [],
  // Download
  fetch: [],
};

// --- Stored settings (persisted to DB — role assignments are model IDs) ---
export const storedSettingsSchema = z.object({
  contactEmail: z.string().default(""),
  zotero: zoteroConfigSchema.default({
    baseUrl: "http://localhost:23119",
    bbtToken: "",
    timeoutMs: 30000,
    pathMappings: [],
  }),
  llmProviders: z.array(llmProviderConfigSchema).default([]),
  llmRoleAssignments: llmRoleAssignmentsSchema.default({
    planner: "",
    answer: "",
    judge: "",
    summarizer: "",
    deepResearch: { coordinator: "", researcher: "", evaluator: "", writer: "" },
  }),
  embedding: embeddingConfigSchema,
  reranker: rerankerConfigSchema,
  ocr: ocrConfigSchema,
  retrieval: retrievalConfigSchema,
  journalQuality: journalQualityConfigSchema.default({
    cacheTtlDays: 30,
    tierThresholds: { tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 },
  }),
  onlineSearch: onlineSearchConfigSchema,
  deepResearch: deepResearchConfigSchema,
});
export type StoredSettings = z.infer<typeof storedSettingsSchema>;

// --- Runtime settings (returned by getSettings() — roles resolved to full LlmProvider) ---
export type RuntimeSettings = StoredSettings & { llm: LlmRoles };

/**
 * POST /api/settings/presets body (action-based CRUD).
 * `data` is a full RuntimeSettings snapshot — preset = complete config the
 * user wants to restore. Stored at ${DATA_DIR}/presets/<name>.json.
 */
export const presetActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("get"), name: presetNameSchema }),
  z.object({
    action: z.literal("apply"),
    name: z.string().min(1),
    data: storedSettingsSchema,
    keepCredentials: z.boolean().default(false),
  }),
  z.object({ action: z.literal("save"), name: presetNameSchema, data: storedSettingsSchema }),
  z.object({ action: z.literal("delete"), name: presetNameSchema }),
]);
export type PresetAction = z.infer<typeof presetActionSchema>;

export const settingsHealthcheckBodySchema = z.object({
  targets: z.array(z.string()).min(1).default(["all"]),
});
export type SettingsHealthcheckBody = z.infer<typeof settingsHealthcheckBodySchema>;

/** Read-only diagnostics use connection fields, independently of unfinished model rows or display names. */
export const llmConnectionSchema = llmProviderConfigSchema.pick({ type: true, apiHost: true, apiKey: true }).extend({
  name: z.string().default(""),
});
export type LlmConnection = z.infer<typeof llmConnectionSchema>;

export const modelDiscoveryBodySchema = z.object({ provider: llmConnectionSchema });
export type ModelDiscoveryBody = z.infer<typeof modelDiscoveryBodySchema>;

export const modelTestBodySchema = z.object({
  provider: llmConnectionSchema,
  model: llmModelEntrySchema.omit({ id: true, name: true }),
});
export type ModelTestBody = z.infer<typeof modelTestBodySchema>;
