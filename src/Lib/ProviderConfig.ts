import type { RuntimeSettings, ProviderBody } from "@/Types/Settings";

/** Extract provider config view from RuntimeSettings (GET /api/settings/providers) */
export function extractProviders(s: RuntimeSettings): ProviderBody {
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
    searchProviders: s.onlineSearch.searchProviders,
    pdfSourceProviders: s.onlineSearch.pdfSourceProviders,
    downloadProviders: s.onlineSearch.downloadProviders,
    fullTextProviders: s.onlineSearch.fullTextProviders,
  };
}
