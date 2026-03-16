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

export function redactProviderSecrets(p: ProviderConfig): ProviderConfig {
  const r = (v: string) => (v.length > 0 ? "***" : "");
  return {
    ...p,
    llmConnections: Object.fromEntries(
      Object.entries(p.llmConnections).map(([k, v]) => [k, { ...v, apiKey: r(v.apiKey) }]),
    ),
    embedding: { ...p.embedding, apiKey: p.embedding.apiKey != null ? r(p.embedding.apiKey) : undefined },
    reranker: { ...p.reranker, apiKey: p.reranker.apiKey != null ? r(p.reranker.apiKey) : undefined },
    ocr: p.ocr.map((o) => ({ ...o, token: r(o.token) })),
    search: Object.fromEntries(
      Object.entries(p.search).map(([k, v]) => {
        if (typeof v["apiKey"] === "string") return [k, { ...v, apiKey: r(v["apiKey"]) }];
        return [k, v];
      }),
    ),
    pdfSources: Object.fromEntries(
      Object.entries(p.pdfSources).map(([k, v]) => {
        if (typeof v["apiKey"] === "string") return [k, { ...v, apiKey: r(v["apiKey"]) }];
        return [k, v];
      }),
    ),
  };
}

/** Restore "***" placeholders with actual secrets from current config */
export function restoreRedactedSecrets(incoming: ProviderConfig, current: ProviderConfig): ProviderConfig {
  const restore = (val: string, fallback: string): string => (val === "***" ? fallback : val);

  return {
    ...incoming,
    llmConnections: Object.fromEntries(
      Object.entries(incoming.llmConnections).map(([k, v]) => [
        k,
        { ...v, apiKey: restore(v.apiKey, current.llmConnections[k]?.apiKey ?? "") },
      ]),
    ),
    embedding: {
      ...incoming.embedding,
      apiKey:
        incoming.embedding.apiKey != null
          ? restore(incoming.embedding.apiKey, current.embedding.apiKey ?? "")
          : incoming.embedding.apiKey,
    },
    reranker: {
      ...incoming.reranker,
      apiKey:
        incoming.reranker.apiKey != null
          ? restore(incoming.reranker.apiKey, current.reranker.apiKey ?? "")
          : incoming.reranker.apiKey,
    },
    ocr: incoming.ocr.map((o) => {
      const match = current.ocr.find((c) => c.provider === o.provider);
      return { ...o, token: restore(o.token, match?.token ?? "") };
    }),
    search: Object.fromEntries(
      Object.entries(incoming.search).map(([k, v]) => {
        if (typeof v["apiKey"] === "string") {
          const incomingKey: string = v["apiKey"];
          const cur = current.search[k];
          const currentKey = cur != null && typeof cur["apiKey"] === "string" ? cur["apiKey"] : "";
          return [k, { ...v, apiKey: restore(incomingKey, currentKey) }];
        }
        return [k, v];
      }),
    ),
    pdfSources: Object.fromEntries(
      Object.entries(incoming.pdfSources).map(([k, v]) => {
        if (typeof v["apiKey"] === "string") {
          const incomingKey: string = v["apiKey"];
          const cur = current.pdfSources[k];
          const currentKey = cur != null && typeof cur["apiKey"] === "string" ? cur["apiKey"] : "";
          return [k, { ...v, apiKey: restore(incomingKey, currentKey) }];
        }
        return [k, v];
      }),
    ),
  };
}
