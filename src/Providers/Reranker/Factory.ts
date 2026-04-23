import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./types";
import { VLLMScoreReranker } from "./VLLMScore";
import { OpenAICompatibleReranker } from "./OpenAICompatible";

export function createRerankerProvider(config: RerankerConfig): RerankerProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMScoreReranker(config);
    case "openai":
      return new OpenAICompatibleReranker(config);
    case "siliconflow":
      return new OpenAICompatibleReranker(config, "siliconflow-reranker");
  }
}
