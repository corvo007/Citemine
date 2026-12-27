import { z } from "zod";
import pMap from "p-map";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { triggerHostCooldown, waitHostCooldown } from "@/Lib/Concurrency/HostCooldown";
import { embeddingRequestLimiter } from "./RequestLimiter";
import { http } from "@/Lib/HttpClient";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/Errors/ApiError";
import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider, EmbeddingUsage } from "./Types";
import { embeddingRequestBatchLimit } from "@/Lib/Models/EmbeddingIdentity";
import { formatEmbeddingInput } from "@/Lib/Models/EmbeddingInput";

const DEFAULT_BATCH_SIZE = 64;
const DEFAULT_CONCURRENCY = 4;

const embeddingResponseSchema = z
  .object({
    data: z.array(
      z.object({ index: z.number().int().nonnegative(), embedding: z.array(z.number().finite()) }).passthrough(),
    ),
    usage: z
      .object({
        prompt_tokens: z.number().int().nonnegative().optional(),
        total_tokens: z.number().int().nonnegative().optional(),
      })
      .optional(),
  })
  .passthrough();

/** Handles OpenAI-compatible batch embedding (input: string[]). Covers OpenAI, Voyage, Jina, SiliconFlow. */
export class OpenAICompatibleEmbedding implements EmbeddingProvider {
  readonly supportsVisual = false;
  private readonly config: EmbeddingConfig;
  private readonly batchSize: number;
  private readonly concurrency: number;
  private readonly serviceName: string;
  private readonly detectDimensions: boolean;

  constructor(config: EmbeddingConfig, serviceName = "openai-embedding", options?: { detectDimensions?: boolean }) {
    this.config = config;
    this.batchSize = Math.min(config.batchSize ?? DEFAULT_BATCH_SIZE, embeddingRequestBatchLimit(config) ?? Infinity);
    this.concurrency = config.concurrency ?? DEFAULT_CONCURRENCY;
    this.serviceName = serviceName;
    this.detectDimensions = options?.detectDimensions === true;
  }

  async embedBatch(
    texts: string[],
    mode: "query" | "document",
    signal?: AbortSignal,
    onUsage?: (usage: EmbeddingUsage) => void,
  ): Promise<number[][]> {
    const batches: string[][] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) {
      batches.push(texts.slice(i, i + this.batchSize).map((text) => formatEmbeddingInput(text, mode, this.config)));
    }

    let totalInputTokens = 0;
    const limiter = embeddingRequestLimiter(this.config, this.concurrency, mode);
    const batchResults = await pMap(
      batches,
      (batch, idx) =>
        withRetry(
          async () => {
            await waitHostCooldown(this.config.baseUrl, signal);
            await limiter.acquire(signal);
            try {
              const { vectors, inputTokens } = await this.requestBatch(batch, signal);
              totalInputTokens += inputTokens;
              return vectors;
            } catch (err) {
              triggerHostCooldown(this.config.baseUrl, err);
              throw err;
            } finally {
              limiter.release();
            }
          },
          {
            label: `${this.serviceName} batch ${idx + 1}/${batches.length}`,
            service: "embedding",
            signal,
          },
        ),
      { concurrency: this.concurrency, stopOnError: true },
    );

    if (onUsage != null && totalInputTokens > 0) onUsage({ inputTokens: totalInputTokens });
    return batchResults.flat();
  }

  private async requestBatch(
    texts: string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; inputTokens: number }> {
    const response = await http.fetch(`${this.config.baseUrl}/embeddings`, {
      method: "POST",
      headers: this.authHeaders(),
      timeout: this.config.timeoutMs,
      signal,
      body: JSON.stringify({
        model: this.config.model,
        input: texts,
        ...(!this.detectDimensions && this.config.dimensions != null ? { dimensions: this.config.dimensions } : {}),
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      this.throwForStatus(response.status, body);
    }

    const parsed = embeddingResponseSchema.parse(await response.json());
    if (parsed.data.length !== texts.length) {
      throw new ProviderError(
        `${this.serviceName}: expected ${texts.length} embeddings, got ${parsed.data.length}`,
        this.serviceName,
        false,
      );
    }
    const indices = new Set(parsed.data.map((row) => row.index));
    if (indices.size !== texts.length || parsed.data.some((row) => row.index >= texts.length)) {
      throw new ProviderError(
        `${this.serviceName}: response indices must cover each input exactly once`,
        this.serviceName,
        false,
      );
    }
    if (!this.detectDimensions && parsed.data.some((row) => row.embedding.length !== this.config.dimensions)) {
      throw new ProviderError(
        `${this.serviceName}: response vector dimensions differ from configuration`,
        this.serviceName,
        false,
      );
    }
    const inputTokens = parsed.usage?.prompt_tokens ?? parsed.usage?.total_tokens ?? 0;
    // Sort by index to ensure original order (OpenAI may reorder)
    return { vectors: parsed.data.sort((a, b) => a.index - b.index).map((d) => d.embedding), inputTokens };
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey.length > 0) h["Authorization"] = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private throwForStatus(status: number, body: string): never {
    const svc = this.serviceName;
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc, status >= 500);
  }
}
