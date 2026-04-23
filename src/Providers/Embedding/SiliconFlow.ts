import { z } from "zod";
import pMap from "p-map";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/ApiError";
import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./types";

const DEFAULT_BATCH_SIZE = 64;
const DEFAULT_CONCURRENCY = 8;

const embeddingResponseSchema = z
  .object({
    data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()) }).passthrough()),
  })
  .passthrough();

/**
 * SiliconFlow embedding provider.
 * Key difference from OpenAI-compatible: sends batch requests **concurrently**
 * (SiliconFlow RPM ≥ 2000, so parallel batch calls dramatically improve throughput).
 */
export class SiliconFlowEmbedding implements EmbeddingProvider {
  readonly supportsVisual = false;
  private readonly config: EmbeddingConfig;
  private readonly batchSize: number;
  private readonly concurrency: number;

  constructor(config: EmbeddingConfig) {
    this.config = config;
    this.batchSize = config.batchSize ?? DEFAULT_BATCH_SIZE;
    this.concurrency = config.concurrency ?? DEFAULT_CONCURRENCY;
  }

  async embedBatch(texts: string[], _mode: "query" | "document", signal?: AbortSignal): Promise<number[][]> {
    const batches: string[][] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) {
      batches.push(texts.slice(i, i + this.batchSize));
    }

    const batchResults = await pMap(
      batches,
      (batch, idx) =>
        withRetry(() => this.requestBatch(batch, signal), {
          label: `siliconflow-embedding batch ${idx + 1}/${batches.length}`,
          signal,
        }),
      { concurrency: this.concurrency, stopOnError: true },
    );

    return batchResults.flat();
  }

  private async requestBatch(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const response = await http.fetch(`${this.config.baseUrl}/embeddings`, {
      method: "POST",
      headers: this.authHeaders(),
      timeout: this.config.timeoutMs,
      signal,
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
        `siliconflow-embedding: expected ${texts.length} embeddings, got ${parsed.data.length}`,
        "siliconflow-embedding",
      );
    }
    return parsed.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey.length > 0) h["Authorization"] = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private throwForStatus(status: number, body: string): never {
    const svc = "siliconflow-embedding";
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc);
  }
}
