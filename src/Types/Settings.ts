import { zoteroConfigSchema } from "@/Types/Zotero";
import { z } from "zod";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { deepResearchConfigSchema } from "@/Types/DeepResearch";
import { presetNameSchema } from "@/Types/Preset";
import {
  databaseProviderSchema,
  searchProviderSchema,
  pdfSourceProviderSchema,
  downloadProviderSchema,
  fullTextProviderSchema,
  fullTextGlobalConfigSchema,
  referenceProviderSchema,
  journalQualityConfigSchema,
  ocrConfigSchema,
  onlineSearchConfigSchema,
  httpUrlSchema,
} from "@/Types/ProviderSettings";

export type { ZoteroConfig } from "@/Types/Zotero";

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
  apiKey: z.string().default("").meta({ secret: true }),
  enabled: z.boolean().default(true),
  /** Max concurrent tool-calling requests to this provider; omitted uses the runtime default (8). */
  concurrency: z.number().int().positive().optional(),
  models: z.array(llmModelEntrySchema).default([]),
});
export type LlmProviderConfig = z.infer<typeof llmProviderConfigSchema>;

// --- Resolved LLM config (used by business logic, flattened from provider + model) ---
export const llmProviderSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini"]),
  /** Configured provider instance ID retained for per-provider circuit-breaker isolation. */
  providerId: z.string().optional(),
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
  /** Provider-level concurrent tool-calling cap resolved from llmProviderConfigSchema.concurrency. */
  concurrency: z.number().int().positive().optional(),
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
  /** Max concurrent reranker requests to this endpoint; omitted uses the runtime default (4). */
  concurrency: z.number().int().positive().optional(),
  instruction: z.string().optional(),
});
export type RerankerConfig = z.infer<typeof rerankerConfigSchema>;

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
    providerId: provider.id || undefined,
    providerName: provider.name,
    baseUrl: provider.apiHost,
    apiKey: provider.apiKey,
    model: model.model,
    baseModel: model.baseModel,
    maxTokens: model.maxTokens,
    temperature: model.temperature,
    thinking: model.thinking,
    concurrency: provider.concurrency,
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
  databaseProviders: z.array(databaseProviderSchema).optional(),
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

// --- Network & Global Proxy ---
/** Global proxy must be supported uniformly by both Impit (Layer 1) and undici (Layer 2). */
const globalProxyUrlSchema = z.string().refine(
  (value) => {
    const trimmed = value.trim();
    if (trimmed.length === 0) return true;
    try {
      return ["http:", "https:", "socks5:", "socks5h:"].includes(new URL(trimmed).protocol);
    } catch {
      return false;
    }
  },
  { message: "Global proxy URL must use http, https, socks5, or socks5h" },
);

export const networkProxySchema = z.object({
  enabled: z.boolean().default(false),
  url: globalProxyUrlSchema.default(""),
  bypass: z.array(z.string().trim().min(1)).default([]),
});
export type NetworkProxyConfig = z.infer<typeof networkProxySchema>;

export const networkConfigSchema = z.object({
  proxy: networkProxySchema.default({ enabled: false, url: "", bypass: [] }),
});
export type NetworkConfig = z.infer<typeof networkConfigSchema>;

/** POST /api/settings/network — global outbound proxy settings */
export const networkBodySchema = networkConfigSchema;
export type NetworkBody = z.infer<typeof networkBodySchema>;

// --- Stored settings (persisted to DB — role assignments are model IDs) ---
export const storedSettingsSchema = z.object({
  contactEmail: z.string().default(""),
  network: networkConfigSchema.default({ proxy: { enabled: false, url: "", bypass: [] } }),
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
  /** Sidecar map of secret field names per provider ID, persisted so telemetry scrubbing stays aware while a plugin is unloaded. */
  pluginSecretFields: z.record(z.string(), z.array(z.string())).optional(),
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
  z.object({ action: z.literal("list") }).strict(),
  z.object({ action: z.literal("get"), name: presetNameSchema }).strict(),
  z
    .object({
      action: z.literal("apply"),
      name: z.string().min(1),
      data: storedSettingsSchema,
      keepCredentials: z.boolean().default(false),
    })
    .strict(),
  z.object({ action: z.literal("save"), name: presetNameSchema, data: storedSettingsSchema }).strict(),
  z.object({ action: z.literal("delete"), name: presetNameSchema }).strict(),
]);
export type PresetAction = z.infer<typeof presetActionSchema>;

export const healthcheckTargetSchema = z.enum(["all", "llm", "embedding", "reranker", "search", "network"]);

export const settingsHealthcheckBodySchema = z
  .object({
    targets: z.array(healthcheckTargetSchema).min(1).default(["all"]),
    /** Optional unsaved candidate proxy when `targets` includes `"network"` (never persisted). */
    proxy: networkProxySchema.optional(),
    /** Optional unsaved embedding config when `targets` includes `"embedding"` (runs minimal live embed check). */
    embedding: embeddingConfigSchema.pick({ provider: true, baseUrl: true, apiKey: true, model: true }).optional(),
    /** Optional unsaved reranker config when `targets` includes `"reranker"` (runs minimal live rerank check). */
    reranker: rerankerConfigSchema.pick({ provider: true, baseUrl: true, apiKey: true, model: true }).optional(),
  })
  .strict();
export type SettingsHealthcheckBody = z.infer<typeof settingsHealthcheckBodySchema>;

/** Read-only diagnostics use connection fields, independently of unfinished model rows or display names. */
export const llmConnectionSchema = llmProviderConfigSchema.pick({ type: true, apiHost: true, apiKey: true }).extend({
  name: z.string().default(""),
});
export type LlmConnection = z.infer<typeof llmConnectionSchema>;

export const modelDiscoveryBodySchema = z.object({ provider: llmConnectionSchema }).strict();
export type ModelDiscoveryBody = z.infer<typeof modelDiscoveryBodySchema>;

export const modelTestBodySchema = z
  .object({
    provider: llmConnectionSchema,
    model: llmModelEntrySchema.omit({ id: true, name: true }),
  })
  .strict();
export type ModelTestBody = z.infer<typeof modelTestBodySchema>;
