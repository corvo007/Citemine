import { readFile } from "node:fs/promises";
import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError, BadRequestError } from "@/Lib/ApiError";
import type { ResolvedEmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./types";

const DEFAULT_CONCURRENCY = 16;

const vllmEmbeddingResponseSchema = z
  .object({
    data: z.array(z.object({ embedding: z.array(z.number()) }).passthrough()),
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
  private readonly config: ResolvedEmbeddingConfig;
  private readonly concurrency: number;

  constructor(config: ResolvedEmbeddingConfig) {
    this.config = config;
    this.concurrency = config.concurrency ?? DEFAULT_CONCURRENCY;
  }

  async embedBatch(texts: string[], _mode: "query" | "document", signal?: AbortSignal): Promise<number[][]> {
    const results: number[][] = new Array(texts.length);
    // Process in concurrent rounds
    for (let i = 0; i < texts.length; i += this.concurrency) {
      const batch = texts.slice(i, i + this.concurrency);
      const vectors = await Promise.all(
        batch.map((text, j) =>
          withRetry(() => this.embedText(text, signal), { label: `vllm-embedding ${i + j}`, signal }),
        ),
      );
      for (let j = 0; j < vectors.length; j++) {
        results[i + j] = vectors[j] as number[];
      }
    }
    return results;
  }

  async embedVisual(text: string, imagePath: string, signal?: AbortSignal): Promise<number[]> {
    try {
      const imageBuffer = await readFile(imagePath);
      const base64 = imageBuffer.toString("base64");
      const dataUrl = `data:image/png;base64,${base64}`;
      return await withRetry(
        () =>
          this.embedWithContent(
            [
              { type: "text", text },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
            signal,
          ),
        { label: "vllm-visual-embedding", signal },
      );
    } catch (err) {
      // Fallback to text-only on visual embedding failure
      console.warn(`[VLLMEmbedding] Visual embedding failed, falling back to text: ${(err as Error).message}`);
      const vectors = await this.embedBatch([text], "document", signal);
      const vec = vectors[0];
      if (vec == null) throw new ProviderError("vllm-embedding: empty fallback vector", "vllm-embedding");
      return vec;
    }
  }

  private async embedText(text: string, signal?: AbortSignal): Promise<number[]> {
    return this.embedWithContent([{ type: "text", text }], signal);
  }

  private async embedWithContent(content: ContentPart[], signal?: AbortSignal): Promise<number[]> {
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
    return vec;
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
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc);
  }
}
