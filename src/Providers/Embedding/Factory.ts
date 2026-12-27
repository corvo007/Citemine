import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./Types";
import { OpenAICompatibleEmbedding } from "./OpenAICompatible";
import { VLLMMessagesEmbedding } from "./VLLMMessages";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { countedEmbedding } from "./Counted";
import { cachedQueryEmbedding } from "./QueryCache";

export function createEmbeddingProvider(
  config: EmbeddingConfig,
  options?: { detectDimensions?: boolean },
): EmbeddingProvider {
  const url = URL.parse(config.baseUrl.trim());
  if (url == null || !["http:", "https:"].includes(url.protocol)) {
    throw new BadRequestError(
      "Embedding baseUrl is missing or invalid. Configure an absolute HTTP(S) URL in Settings → Embedding " +
        "or POST /api/settings/embedding for the daemon's current data directory.",
    );
  }
  config = { ...config, baseUrl: config.baseUrl.trim().replace(/\/+$/, "") };
  const counted = countedEmbedding(createProvider(config, options), config);
  // Dimension probes must always hit the live remote endpoint.
  return options?.detectDimensions === true ? counted : cachedQueryEmbedding(counted, config);
}

function createProvider(config: EmbeddingConfig, options?: { detectDimensions?: boolean }): EmbeddingProvider {
  switch (config.provider) {
    case "vllm":
      return new VLLMMessagesEmbedding(config);
    case "openai":
      return new OpenAICompatibleEmbedding(config, "openai-embedding", options);
    case "siliconflow":
      return new OpenAICompatibleEmbedding(config, "siliconflow-embedding", options);
  }
}
