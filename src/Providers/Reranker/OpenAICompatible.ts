import { z } from "zod";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { triggerHostCooldown, waitHostCooldown } from "@/Lib/Concurrency/HostCooldown";
import { rerankerRequestLimiter } from "./RequestLimiter";
import { http } from "@/Lib/HttpClient";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/Errors/ApiError";
import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./Types";
import { getRerankerInputTokens, orderRerankerScores, rerankerUsageEnvelopeSchema } from "@/Lib/Models/RerankerScores";

const rerankResponseSchema = rerankerUsageEnvelopeSchema
  .extend({
    results: z.array(
      z.object({ index: z.number().int().nonnegative(), relevance_score: z.number().finite() }).passthrough(),
    ),
  })
  .passthrough();

/**
 * OpenAI-compatible reranker (Jina /v1/rerank format).
 * Also covers Gemini reranker and SiliconFlow (same endpoint shape,
 * with optional `instruction` for Qwen3-Reranker and `top_n`).
 */
export class OpenAICompatibleReranker implements RerankerProvider {
  private readonly config: RerankerConfig;
  private readonly serviceName: string;

  constructor(config: RerankerConfig, serviceName = "openai-reranker") {
    this.config = config;
    this.serviceName = serviceName;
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
      {
        label: this.serviceName,
        service: "reranker",
        signal,
      },
    );
  }

  private async request(
    query: string,
    documents: string[],
    signal?: AbortSignal,
  ): Promise<{ scores: number[]; inputTokens: number | null }> {
    const truncated = documents.map((d) => d.slice(0, this.config.maxInputChars));

    const body = {
      model: this.config.model,
      query,
      documents: truncated,
      top_n: documents.length,
      ...(this.config.instruction != null &&
      this.config.instruction.length > 0 &&
      this.config.model.includes("Qwen3-Reranker")
        ? { instruction: this.config.instruction }
        : {}),
    };

    const response = await http.fetch(`${this.config.baseUrl}/rerank`, {
      method: "POST",
      headers: this.authHeaders(),
      timeout: this.config.timeoutMs,
      signal,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      this.throwForStatus(response.status, text);
    }

    const parsed = rerankResponseSchema.parse(await response.json());
    const scores = orderRerankerScores(
      parsed.results.map((r) => ({ index: r.index, score: r.relevance_score })),
      documents.length,
      this.serviceName,
    );
    return { scores, inputTokens: getRerankerInputTokens(parsed) };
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
