import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/ApiError";
import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./types";

const rerankResponseSchema = z
  .object({
    results: z.array(z.object({ index: z.number(), relevance_score: z.number() }).passthrough()),
  })
  .passthrough();

/**
 * SiliconFlow reranker provider.
 * Extends OpenAI-compatible /v1/rerank with:
 * - `instruction`: Qwen3-Reranker specific guidance for relevance assessment
 * - `top_n`: server-side truncation (saves bandwidth)
 */
export class SiliconFlowReranker implements RerankerProvider {
  private readonly config: RerankerConfig;

  constructor(config: RerankerConfig) {
    this.config = config;
  }

  async rerank(query: string, documents: string[], signal?: AbortSignal): Promise<number[]> {
    return withRetry(() => this.request(query, documents, signal), { label: "siliconflow-reranker", signal });
  }

  private async request(query: string, documents: string[], signal?: AbortSignal): Promise<number[]> {
    const truncated = documents.map((d) => d.slice(0, this.config.maxInputChars));

    const body: Record<string, unknown> = {
      model: this.config.model,
      query,
      documents: truncated,
      top_n: documents.length,
    };
    // instruction is Qwen3-Reranker exclusive — sending it to other models causes errors
    if (
      this.config.instruction != null &&
      this.config.instruction.length > 0 &&
      this.config.model.includes("Qwen3-Reranker")
    ) {
      body.instruction = this.config.instruction;
    }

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
    // Pad missing indices with 0 when top_n < documents.length
    const scores = new Array<number>(documents.length).fill(0);
    for (const r of parsed.results) {
      if (r.index < scores.length) scores[r.index] = r.relevance_score;
    }
    return scores;
  }

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey.length > 0) h["Authorization"] = `Bearer ${this.config.apiKey}`;
    return h;
  }

  private throwForStatus(status: number, body: string): never {
    const svc = "siliconflow-reranker";
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc);
  }
}
