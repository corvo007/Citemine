import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./types";
import { OpenAICompatibleEmbedding } from "./OpenAICompatible";
import { VLLMMessagesEmbedding } from "./VLLMMessages";

export function createEmbeddingProvider(config: EmbeddingConfig): EmbeddingProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMMessagesEmbedding(config);
    case "openai":
      return new OpenAICompatibleEmbedding(config);
    case "siliconflow":
      return new OpenAICompatibleEmbedding(config, "siliconflow-embedding");
  }
}
