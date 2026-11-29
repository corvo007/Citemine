import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./Types";
import { OpenAICompatibleEmbedding } from "./OpenAICompatible";
import { VLLMMessagesEmbedding } from "./VLLMMessages";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { countedEmbedding } from "./Counted";

export function createEmbeddingProvider(config: EmbeddingConfig): EmbeddingProvider {
  const url = URL.parse(config.baseUrl.trim());
  if (url == null || !["http:", "https:"].includes(url.protocol)) {
    throw new BadRequestError(
      "Embedding baseUrl is missing or invalid. Configure an absolute HTTP(S) URL in Settings → Embedding " +
        "or POST /api/settings/embedding for the daemon's current data directory.",
    );
  }
  config = { ...config, baseUrl: config.baseUrl.trim().replace(/\/+$/, "") };
  return countedEmbedding(createProvider(config), config);
}

function createProvider(config: EmbeddingConfig): EmbeddingProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMMessagesEmbedding(config);
    case "openai":
      return new OpenAICompatibleEmbedding(config);
    case "siliconflow":
      return new OpenAICompatibleEmbedding(config, "siliconflow-embedding");
  }
}
