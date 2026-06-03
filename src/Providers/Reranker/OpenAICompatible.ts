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
    return withRetry(
      async () => {
        const { scores, inputTokens } = await this.request(query, documents, signal);
        if (onUsage != null && inputTokens > 0) onUsage({ inputTokens });
        return scores;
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
  ): Promise<{ scores: number[]; inputTokens: number }> {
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
    if (parsed.results.length !== documents.length) {
      throw new ProviderError(`Reranker returned ${parsed.results.length} results for ${documents.length} documents`);
    }
    const scores = new Array<number>(documents.length).fill(0);
    for (const r of parsed.results) {
      if (r.index < scores.length) scores[r.index] = r.relevance_score;
    }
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
    const svc = this.serviceName;
    if (status === 401 || status === 403) throw new AuthError(`${svc}: ${body}`, svc);
    if (status === 429) throw new RateLimitError(`${svc}: ${body}`, svc);
    if (status >= 500) throw new ServiceUnavailableError(`${svc}: ${body}`, svc);
    throw new ProviderError(`${svc} error: ${status} ${body}`, svc, status >= 500);
  }
}
