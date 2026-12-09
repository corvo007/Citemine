import { z } from "zod";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { triggerHostCooldown, waitHostCooldown } from "@/Lib/Concurrency/HostCooldown";
import { rerankerRequestLimiter } from "./RequestLimiter";
import { http } from "@/Lib/HttpClient";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/Errors/ApiError";
import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./Types";
import { log } from "@/Lib/Logger";
import {
  getRerankerInputTokens,
  indexedRerankerScoreSchema,
  orderRerankerScores,
  rerankerUsageEnvelopeSchema,
} from "@/Lib/Models/RerankerScores";

const vllmScoreResponseSchema = rerankerUsageEnvelopeSchema
  .extend({
    data: z.array(indexedRerankerScoreSchema.passthrough()),
  })
  .passthrough();

/**
 * vLLM /v1/score reranker (text_1 + text_2[] format).
 * Used by Qwen3-Reranker and other vLLM-served rerankers.
 */
export class VLLMScoreReranker implements RerankerProvider {
  private readonly config: RerankerConfig;

  constructor(config: RerankerConfig) {
    this.config = config;
  }

  async rerank(
    query: string,
    documents: string[],
    signal?: AbortSignal,
    onUsage?: (usage: { inputTokens: number }) => void,
  ): Promise<number[]> {
    const limiter = rerankerRequestLimiter(this.config);
    return withRetry(
      async () => {
        await waitHostCooldown(this.config.baseUrl, signal);
        await limiter.acquire(signal);
        try {
          const { scores, inputTokens } = await this.request(query, documents, signal);
          if (onUsage != null && inputTokens != null) onUsage({ inputTokens });
          return scores;
        } catch (err) {
          triggerHostCooldown(this.config.baseUrl, err);
          throw err;
        } finally {
          limiter.release();
        }
      },
      { label: "vllm-reranker", service: "reranker", signal },
    );
  }

  private async request(
    query: string,
    documents: string[],
    signal?: AbortSignal,
  ): Promise<{ scores: number[]; inputTokens: number | null }> {
    let charLimit = this.config.maxInputChars;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.doRequest(query, documents, charLimit, signal);
      } catch (err) {
        const msg = (err as Error).message;
        if (msg.includes("maximum context length") && charLimit > 500) {
          charLimit = Math.floor(charLimit * 0.6);
          log.warn({ module: "Reranker" }, `Token limit hit, reducing to ${charLimit} chars and retrying`);
          continue;
        }
        throw err;
      }
    }
    return this.doRequest(query, documents, charLimit, signal);
  }

  private async doRequest(
    query: string,
    documents: string[],
    charLimit: number,
    signal?: AbortSignal,
  ): Promise<{ scores: number[]; inputTokens: number | null }> {
    const truncated = documents.map((d) => d.slice(0, charLimit));

    const response = await http.fetch(`${this.config.baseUrl}/score`, {
      method: "POST",
      headers: this.authHeaders(),
      timeout: this.config.timeoutMs,
      signal,
      body: JSON.stringify({
        model: this.config.model,
        text_1: query,
        text_2: truncated,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      this.throwForStatus(response.status, body);
    }

    const parsed = vllmScoreResponseSchema.parse(await response.json());
    const scores = orderRerankerScores(parsed.data, documents.length, "vllm-reranker");
    return { scores, inputTokens: getRerankerInputTokens(parsed) };
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey.length > 0) h["Authorization"] = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private throwForStatus(status: number, body: string): never {
    const svc = "vllm-reranker";
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc, status >= 500);
  }
}
