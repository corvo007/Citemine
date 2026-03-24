import type { RuntimeSettings, ProviderBody } from "@/Types/Settings";

/** Extract provider config view from RuntimeSettings (GET /api/settings/providers) */
export function extractProviders(s: RuntimeSettings): ProviderBody {
  return {
    llmConnections: { ...s.llmConnections },
    llmModels: { ...s.llmModels },
    embeddingModels: { ...s.embeddingModels },
    rerankerModels: { ...s.rerankerModels },
    ocr: s.ocr.providers,
    searchProviders: s.onlineSearch.searchProviders,
    pdfSourceProviders: s.onlineSearch.pdfSourceProviders,
    downloadProviders: s.onlineSearch.downloadProviders,
    fullTextProviders: s.onlineSearch.fullTextProviders,
  };
}
