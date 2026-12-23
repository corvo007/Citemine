import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./Types";
import { VLLMScoreReranker } from "./VLLMScore";
import { OpenAICompatibleReranker } from "./OpenAICompatible";
import { countedReranker } from "./Counted";

export function createRerankerProvider(config: RerankerConfig): RerankerProvider {
  return countedReranker(createProvider(config), config);
}

function createProvider(config: RerankerConfig): RerankerProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMScoreReranker(config);
    case "openai":
      return new OpenAICompatibleReranker(config);
    case "siliconflow":
      return new OpenAICompatibleReranker(config, "siliconflow-reranker");
  }
}
