import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";
import { AuthError, RateLimitError, ServiceUnavailableError, ProviderError } from "@/Lib/ApiError";
import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./types";
import { log } from "@/Lib/Logger";

const vllmScoreResponseSchema = z
  .object({
    data: z.array(z.object({ index: z.number(), score: z.number() }).passthrough()),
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
    return withRetry(
      async () => {
        const { scores, inputTokens } = await this.request(query, documents, signal);
        if (onUsage != null && inputTokens > 0) onUsage({ inputTokens });
        return scores;
      },
      { label: "vllm-reranker", signal, shouldRetry: (err) => err.name !== "AbortError" },
    );
  }

  private async request(
    query: string,
    documents: string[],
    signal?: AbortSignal,
  ): Promise<{ scores: number[]; inputTokens: number }> {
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
  ): Promise<{ scores: number[]; inputTokens: number }> {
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
    if (parsed.data.length !== documents.length) {
      throw new ProviderError(
        `vllm-reranker: expected ${documents.length} scores, got ${parsed.data.length}`,
        "vllm-reranker",
      );
    }
    const scores = parsed.data.sort((a, b) => a.index - b.index).map((d) => d.score);
    const raw = parsed as unknown as Record<string, unknown>;
    const usage = raw.usage as Record<string, number> | undefined;
    return { scores, inputTokens: usage?.prompt_tokens ?? usage?.total_tokens ?? 0 };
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
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc);
  }
}
