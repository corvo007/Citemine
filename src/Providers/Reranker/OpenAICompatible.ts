import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/ApiError";
import type { ResolvedRerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./types";

const rerankResponseSchema = z
  .object({
    results: z.array(z.object({ index: z.number(), relevance_score: z.number() }).passthrough()),
  })
  .passthrough();

/**
 * OpenAI-compatible reranker (Jina /v1/rerank format).
 * Also covers Gemini reranker (same endpoint shape).
 */
export class OpenAICompatibleReranker implements RerankerProvider {
  private readonly config: ResolvedRerankerConfig;

  constructor(config: ResolvedRerankerConfig) {
    this.config = config;
  }

  async rerank(query: string, documents: string[], signal?: AbortSignal): Promise<number[]> {
    return withRetry(() => this.request(query, documents, signal), { label: "openai-reranker", signal });
  }

  private async request(query: string, documents: string[], signal?: AbortSignal): Promise<number[]> {
    const truncated = documents.map((d) => d.slice(0, this.config.maxInputChars));
    const fetchSignal =
      signal != null
        ? AbortSignal.any([signal, AbortSignal.timeout(this.config.timeoutMs)])
        : AbortSignal.timeout(this.config.timeoutMs);

    const response = await fetch(`${this.config.baseUrl}/rerank`, {
      method: "POST",
      headers: this.authHeaders(),
      signal: fetchSignal,
      body: JSON.stringify({
        model: this.config.model,
        query,
        documents: truncated,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      this.throwForStatus(response.status, body);
    }

    const parsed = rerankResponseSchema.parse(await response.json());
    if (parsed.results.length !== documents.length) {
      throw new ProviderError(
        `openai-reranker: expected ${documents.length} scores, got ${parsed.results.length}`,
        "openai-reranker",
      );
    }
    // Return scores in original document order
    return parsed.results.sort((a, b) => a.index - b.index).map((d) => d.relevance_score);
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey.length > 0) h["Authorization"] = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private throwForStatus(status: number, body: string): never {
    const svc = "openai-reranker";
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc);
  }
}
