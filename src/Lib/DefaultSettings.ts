// Replaces the old presets/{defaults,providers,balanced}.json seed pipeline.
// Credentials are empty by design — Services/Preflight.ts gates execution
// until the user configures providers via CLI / API / `preset apply`.
import { DEFAULT_REFERENCE_PROVIDERS } from "@/Types/ProviderSettings";
import { type StoredSettings } from "@/Types/Settings";

export const DEFAULT_STORED_SETTINGS: StoredSettings = {
  contactEmail: "",
  network: { proxy: { enabled: false, url: "", bypass: [] } },
  zotero: { baseUrl: "http://localhost:23119", bbtToken: "", timeoutMs: 30000, pathMappings: [] },

  llmProviders: [],

  llmRoleAssignments: {
    planner: "",
    answer: "",
    judge: "",
    summarizer: "",
    deepResearch: { coordinator: "", researcher: "", evaluator: "", writer: "" },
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
    // 11-08: 20 s (from 187 successful calls, all ≤ 17.5 s) timed out 11 times in 13 local runs during a slow
    // night (01–03 JST) and every retry succeeded, so the margin was too thin; back to 30 s by user decision
    timeoutMs: 30000,
    concurrency: 4,
  },

  ocr: {
    providers: [
      {
        provider: "local_docling",
        enabled: true,
        confidenceThreshold: 0.25,
        enableTableRecognition: true,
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
    answerPassages: 60,
    judgeConcurrency: 8,
    skipImages: true,
    minArticleWords: 1000,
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
    s2Recommendations: false,
    searchProviders: [
      { provider: "semantic_scholar", enabled: true, apiKey: "", timeoutMs: 15000 },
      { provider: "semantic_scholar_internal", enabled: false, proxyUrl: "", timeoutMs: 45000 },
      { provider: "crossref", enabled: true, timeoutMs: 15000 },
      { provider: "openalex", enabled: true, apiKey: "", timeoutMs: 15000 },
      { provider: "arxiv", enabled: true, timeoutMs: 15000 },
      { provider: "pubmed", enabled: true, timeoutMs: 15000 },
      { provider: "biorxiv", enabled: true, timeoutMs: 15000 },
    ],
    pdfSourceProviders: [{ provider: "oa_direct", enabled: true, skipHeadValidation: false }],
    // 11-01–11-07: 101 successful PDF fetches took at most 18.2 s; one timeout plus its retry took 62 s
    downloadProviders: [{ provider: "fetch", enabled: true, timeoutMs: 20000 }],
    fullTextProviders: [
      // Per publisher HTML fetch (was a fixed 15 s that ignored this value); 51 successes took at most 5.9 s
      { provider: "html_scraper", enabled: true, timeoutMs: 15000 },
    ],
    fullText: { enabled: true, fallbackToPdf: true },
    referenceProviders: DEFAULT_REFERENCE_PROVIDERS,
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
