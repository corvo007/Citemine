import type {
  RuntimeSettings,
  LlmConnection,
  LlmModel,
  EmbeddingConfig,
  RerankerConfig,
  OcrProviderConfig,
} from "@/Types/Settings";

/** Provider config view — GET/POST /api/settings/providers */
export interface ProviderConfig {
  llmConnections: Record<string, LlmConnection>;
  llmModels: Record<string, LlmModel>;
  embedding: EmbeddingConfig;
  reranker: Omit<RerankerConfig, "topN">;
  ocr: OcrProviderConfig[];
  search: Record<string, Record<string, unknown>>;
  pdfSources: Record<string, Record<string, unknown>>;
}

export function extractProviders(s: RuntimeSettings): ProviderConfig {
  const search: Record<string, Record<string, unknown>> = {};
  for (const sp of s.onlineSearch.searchProviders) {
    const { provider: name, enabled: _, ...rest } = sp;
    search[name] = rest;
  }

  const pdfSources: Record<string, Record<string, unknown>> = {};
  for (const ps of s.onlineSearch.pdfSourceProviders) {
    const { provider: name, enabled: _, ...rest } = ps;
    pdfSources[name] = rest;
  }

  return {
    llmConnections: { ...s.llmConnections },
    llmModels: { ...s.llmModels },
    embedding: s.embedding,
    reranker: {
      baseUrl: s.reranker.baseUrl,
      apiKey: s.reranker.apiKey,
      model: s.reranker.model,
      maxInputChars: s.reranker.maxInputChars,
      timeoutMs: s.reranker.timeoutMs,
    },
    ocr: s.ocr.providers,
    search,
    pdfSources,
  };
}
