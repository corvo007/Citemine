import type { ResolvedRerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./types";
import { VLLMScoreReranker } from "./VLLMScore";
import { OpenAICompatibleReranker } from "./OpenAICompatible";

export function createRerankerProvider(config: ResolvedRerankerConfig): RerankerProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMScoreReranker(config);
    case "openai":
      return new OpenAICompatibleReranker(config);
  }
}
