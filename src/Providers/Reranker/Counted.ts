import { errorKind, recordProviderAttempt, track } from "@/Lib/Telemetry/Telemetry";
import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./Types";

/** Every rerank call counted for telemetry: documents, duration, tokens, score range, and the error. */
export function countedReranker(inner: RerankerProvider, config: RerankerConfig): RerankerProvider {
  const name = `${config.provider}:${config.model}`;
  return {
    async rerank(query, documents, signal, onUsage) {
      const started = Date.now();
      let tokens: number | null = null;
      const record = (error: unknown, scores: number[] | null) => {
        const durationMs = Date.now() - started;
        if (error instanceof Error && error.name === "AbortError") return;
        recordProviderAttempt("reranker", name, { ok: error == null, durationMs, error });
        const sorted = scores != null ? [...scores].sort((a, b) => b - a) : [];
        track("rerank_call", {
          provider: config.provider,
          model: config.model,
          base_url: config.baseUrl,
          query,
          documents: documents.length,
          input_tokens: tokens,
          duration_ms: durationMs,
          top_score: sorted[0] ?? null,
          median_score: sorted.length > 0 ? (sorted[Math.floor(sorted.length / 2)] ?? null) : null,
          above_05: sorted.filter((s) => s >= 0.5).length,
          outcome: error == null ? "ok" : "error",
          error_kind: error != null ? errorKind(error) : null,
          error_message: error instanceof Error ? error.message : null,
        });
      };
      try {
        const scores = await inner.rerank(query, documents, signal, (usage) => {
          tokens = usage.inputTokens;
          onUsage?.(usage);
        });
        record(null, scores);
        return scores;
      } catch (err) {
        record(err, null);
        throw err;
      }
    },
  };
}
