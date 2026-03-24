import { createEmbeddingProvider } from "@/Providers/Embedding/Factory";
import { createRerankerProvider } from "@/Providers/Reranker/Factory";
import { getSettings } from "@/Services/Settings";
import type { EmbeddingProvider } from "@/Providers/Embedding/types";
import type { RerankerProvider } from "@/Providers/Reranker/types";

let embeddingProvider: EmbeddingProvider | null = null;
let rerankerProvider: RerankerProvider | null = null;

export function getEmbeddingProvider(): EmbeddingProvider {
  if (embeddingProvider == null) {
    embeddingProvider = createEmbeddingProvider(getSettings().embedding);
  }
  return embeddingProvider;
}

export function getRerankerProvider(): RerankerProvider {
  if (rerankerProvider == null) {
    rerankerProvider = createRerankerProvider(getSettings().reranker);
  }
  return rerankerProvider;
}

/** Call after POST /api/settings/providers so next get* call rebuilds with new config */
export function invalidateProviders(): void {
  embeddingProvider = null;
  rerankerProvider = null;
}
