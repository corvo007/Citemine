import type { ResolvedEmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./types";
import { OpenAICompatibleEmbedding } from "./OpenAICompatible";
import { VLLMMessagesEmbedding } from "./VLLMMessages";

export function createEmbeddingProvider(config: ResolvedEmbeddingConfig): EmbeddingProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMMessagesEmbedding(config);
    case "openai":
      return new OpenAICompatibleEmbedding(config);
  }
}
