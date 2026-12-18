import { readFile } from "node:fs/promises";
import { z } from "zod";
import pMap from "p-map";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { embeddingRequestLimiter } from "./RequestLimiter";
import { http } from "@/Lib/HttpClient";
import {
  AuthError,
  RateLimitError,
  ServiceUnavailableError,
  ProviderError,
  BadRequestError,
} from "@/Lib/Errors/ApiError";
import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./Types";
import { log } from "@/Lib/Logger";

const DEFAULT_CONCURRENCY = 16;

const vllmEmbeddingResponseSchema = z
  .object({
    data: z.array(z.object({ embedding: z.array(z.number().finite()) }).passthrough()),
    usage: z
      .object({
        prompt_tokens: z.number().optional(),
        total_tokens: z.number().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

/**
 * vLLM messages-format embedding (Qwen3-VL-Embedding and similar).
 * Uses messages format to maintain the same vector space as visual embeddings.
 * Sends individual concurrent requests — GPU handles internal batching via continuous batching.
 */
export class VLLMMessagesEmbedding implements EmbeddingProvider {
  readonly supportsVisual = true;
  private readonly config: EmbeddingConfig;
  private readonly concurrency: number;

  constructor(config: EmbeddingConfig) {
    this.config = config;
    this.concurrency = config.concurrency ?? DEFAULT_CONCURRENCY;
  }

  async embedBatch(
    texts: string[],
    mode: "query" | "document",
    signal?: AbortSignal,
    onUsage?: (usage: { inputTokens: number }) => void,
  ): Promise<number[][]> {
    let totalInputTokens = 0;
    const limiter = embeddingRequestLimiter(this.config, this.concurrency, mode);
    const vectors = await pMap(
      texts,
      (text, idx) =>
        withRetry(
          async () => {
            await limiter.acquire(signal);
            try {
              const { vector, inputTokens } = await this.embedWithContent([{ type: "text", text }], signal);
              totalInputTokens += inputTokens;
              return vector;
            } finally {
              limiter.release();
            }
          },
          { label: `vllm-embedding ${idx}`, service: "embedding", signal },
        ),
      { concurrency: this.concurrency, stopOnError: true },
    );
    if (onUsage != null && totalInputTokens > 0) onUsage({ inputTokens: totalInputTokens });
    return vectors;
  }

  async embedVisual(text: string, imagePath: string, signal?: AbortSignal): Promise<number[]> {
    try {
      const imageBuffer = await readFile(imagePath);
      const base64 = imageBuffer.toString("base64");
      const dataUrl = `data:image/png;base64,${base64}`;
      const result = await withRetry(
        () =>
          this.embedWithContent(
            [
              { type: "text", text },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
            signal,
          ),
        { label: "vllm-visual-embedding", service: "embedding", signal },
      );
      return result.vector;
    } catch (err) {
      // Fallback to text-only on visual embedding failure
      log.warn({ module: "VLLMEmbedding" }, `Visual embedding failed, falling back to text: ${(err as Error).message}`);
      const vectors = await this.embedBatch([text], "document", signal);
      const vec = vectors[0];
      if (vec == null) throw new ProviderError("vllm-embedding: empty fallback vector", "vllm-embedding");
      return vec;
    }
  }

  private async embedWithContent(
    content: ContentPart[],
    signal?: AbortSignal,
  ): Promise<{ vector: number[]; inputTokens: number }> {
    const response = await http.fetch(`${this.config.baseUrl}/embeddings`, {
      method: "POST",
      headers: this.authHeaders(),
      timeout: this.config.timeoutMs,
      signal,
      body: JSON.stringify({
        model: this.config.model,
        messages: [{ role: "user", content }],
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      this.throwForStatus(response.status, body);
    }

    const parsed = vllmEmbeddingResponseSchema.parse(await response.json());
    const vec = parsed.data[0]?.embedding;
    if (vec == null) throw new ProviderError("vllm-embedding: missing embedding in response", "vllm-embedding");
    if (parsed.data.length !== 1 || vec.length !== this.config.dimensions) {
      throw new ProviderError(
        "vllm-embedding: response count or dimensions differ from configuration",
        "vllm-embedding",
      );
    }
    return { vector: vec, inputTokens: parsed.usage?.prompt_tokens ?? parsed.usage?.total_tokens ?? 0 };
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey.length > 0) h["Authorization"] = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private throwForStatus(status: number, body: string): never {
    const svc = "vllm-embedding";
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status === 400 || status === 422) throw new BadRequestError(`${svc}: ${body}`, { provider: svc });
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc, status >= 500);
  }
}
