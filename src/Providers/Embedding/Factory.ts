import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./types";
import { OpenAICompatibleEmbedding } from "./OpenAICompatible";
import { VLLMMessagesEmbedding } from "./VLLMMessages";
import { SiliconFlowEmbedding } from "./SiliconFlow";

export function createEmbeddingProvider(config: EmbeddingConfig): EmbeddingProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMMessagesEmbedding(config);
    case "openai":
      return new OpenAICompatibleEmbedding(config);
    case "siliconflow":
      return new SiliconFlowEmbedding(config);
  }
}
