// Replaces the old presets/{defaults,providers,balanced}.json seed pipeline.
// Credentials are empty by design — Services/Preflight.ts gates execution
// until the user configures providers via CLI / API / `preset apply`.
import type { RuntimeSettings, LlmProvider } from "@/Types/Settings";

const PLACEHOLDER_LLM: LlmProvider = {
  provider: "openai",
  baseUrl: "",
  apiKey: "",
  model: "unconfigured",
  maxTokens: 4096,
  temperature: 0.3,
};

export const DEFAULT_RUNTIME_SETTINGS: RuntimeSettings = {
  contactEmail: "",

  llmProviders: [],

  // Roles point to placeholder configs until user adds at least one provider.
  // resolveAllRoles() / Preflight will fail clearly when invoked with these.
  llm: {
    planner: PLACEHOLDER_LLM,
    answer: PLACEHOLDER_LLM,
    summarizer: PLACEHOLDER_LLM,
    deepResearch: {
      coordinator: PLACEHOLDER_LLM,
      researcher: PLACEHOLDER_LLM,
      evaluator: PLACEHOLDER_LLM,
      writer: PLACEHOLDER_LLM,
    },
  },

  embedding: {
    provider: "siliconflow",
    baseUrl: "",
    apiKey: "",
    model: "Qwen/Qwen3-VL-Embedding-8B",
    dimensions: 4096,
    maxInputChars: 8000,
    timeoutMs: 30000,
    batchSize: 64,
    concurrency: 4,
  },

  reranker: {
    provider: "siliconflow",
    baseUrl: "",
    apiKey: "",
    model: "Qwen/Qwen3-Reranker-8B",
    topN: 100,
    maxInputChars: 8000,
    timeoutMs: 30000,
  },

  ocr: {
    providers: [
      {
        provider: "local_docling",
        enabled: true,
        confidenceThreshold: 0.25,
        enableTableRecognition: true,
        tableRecognizer: "slanet",
      },
    ],
    ocrMode: "fallback",
  },

  retrieval: {
    ftsWeight: 1.0,
    annWeight: 1.0,
    rrfK: 60,
    maxCandidates: 50,
    minRerankScore: 0.05,
    skipImages: true,
  },

  journalQuality: {
    cacheTtlDays: 30,
    tierThresholds: { tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 },
  },

  onlineSearch: {
    maxResults: 20,
    overFetchMultiplier: 2,
    targetIngested: 5,
    initialConcurrency: 6,
    maxConcurrency: 10,
    stallThresholdMs: 10000,
    topCandidates: 10,
    acquisitionMode: "race",
    searchProviders: [
      { provider: "semantic_scholar", enabled: true, timeoutMs: 15000 },
      { provider: "crossref", enabled: true, timeoutMs: 15000 },
      { provider: "openalex", enabled: true, timeoutMs: 15000 },
      { provider: "arxiv", enabled: true, timeoutMs: 15000 },
      { provider: "pubmed", enabled: true, timeoutMs: 15000 },
      { provider: "biorxiv", enabled: true, timeoutMs: 15000 },
    ],
    pdfSourceProviders: [{ provider: "oa_direct", enabled: true, skipHeadValidation: false }],
    downloadProviders: [{ provider: "fetch", enabled: true, timeoutMs: 30000 }],
    fullTextProviders: [
      { provider: "html_scraper", enabled: true, timeoutMs: 30000, capsolverApiKey: "", browserFallback: false },
    ],
    fullText: { enabled: true, fallbackToPdf: true },
  },

  deepResearch: {
    maxRounds: 2,
    maxStepsPerAgent: 23,
    maxCoordinatorSteps: 25,
    maxWriterSteps: 25,
    maxEvaluatorSteps: 30,
    maxReviewerSteps: 25,
    maxParallelAgents: 5,
  },
};
