import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/ApiError";
import type { ResolvedEmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./types";

const DEFAULT_BATCH_SIZE = 64;

const embeddingResponseSchema = z
  .object({
    data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()) }).passthrough()),
  })
  .passthrough();

/** Handles OpenAI-compatible batch embedding (input: string[]). Covers OpenAI, Voyage, Jina. */
export class OpenAICompatibleEmbedding implements EmbeddingProvider {
  readonly supportsVisual = false;
  private readonly config: ResolvedEmbeddingConfig;
  private readonly batchSize: number;

  constructor(config: ResolvedEmbeddingConfig) {
    this.config = config;
    this.batchSize = config.batchSize ?? DEFAULT_BATCH_SIZE;
  }

  async embedBatch(texts: string[], _mode: "query" | "document", signal?: AbortSignal): Promise<number[][]> {
    const results: number[][] = [];
    // Sequential batches — already batch requests, QPS is low
    for (let i = 0; i < texts.length; i += this.batchSize) {
      const batch = texts.slice(i, i + this.batchSize);
      const vectors = await withRetry(() => this.requestBatch(batch, signal), {
        label: `openai-embedding batch ${Math.floor(i / this.batchSize) + 1}`,
        signal,
      });
      results.push(...vectors);
    }
    return results;
  }

  private async requestBatch(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const fetchSignal =
      signal != null
        ? AbortSignal.any([signal, AbortSignal.timeout(this.config.timeoutMs)])
        : AbortSignal.timeout(this.config.timeoutMs);

    const response = await fetch(`${this.config.baseUrl}/embeddings`, {
      method: "POST",
      headers: this.authHeaders(),
      signal: fetchSignal,
      body: JSON.stringify({
        model: this.config.model,
        input: texts,
        ...(this.config.dimensions != null ? { dimensions: this.config.dimensions } : {}),
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      this.throwForStatus(response.status, body);
    }

    const parsed = embeddingResponseSchema.parse(await response.json());
    if (parsed.data.length !== texts.length) {
      throw new ProviderError(
        `openai-embedding: expected ${texts.length} embeddings, got ${parsed.data.length}`,
        "openai-embedding",
      );
    }
    // Sort by index to ensure original order (OpenAI may reorder)
    return parsed.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey.length > 0) h["Authorization"] = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private throwForStatus(status: number, body: string): never {
    const svc = "openai-embedding";
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc);
  }
}
