import { activeRunId, recordRunRerank } from "@/Lib/Telemetry/RunAccumulator";
import { recordProviderAttempt } from "@/Lib/Telemetry/Telemetry";
import type { RerankerConfig } from "@/Types/Settings";
import type { RerankerProvider } from "./Types";

/** Every rerank call counted for telemetry (`provider_attempts` + per-run accumulator; never sends query text). */
export function countedReranker(inner: RerankerProvider, config: RerankerConfig): RerankerProvider {
  const name = `${config.provider}:${config.model}`;
  return {
    async rerank(_query, documents, signal, onUsage) {
      const started = Date.now();
      const runId = activeRunId();
      const record = (error: unknown, scores: number[] | null) => {
        const durationMs = Date.now() - started;
        if (error instanceof Error && error.name === "AbortError") return;
        recordProviderAttempt("reranker", name, { ok: error == null, durationMs, error });
        const sorted = scores != null ? [...scores].sort((a, b) => b - a) : [];
        if (runId != null) {
          recordRunRerank(runId, {
            durationMs,
            docs: documents.length,
            topScore: sorted[0] ?? null,
            medianScore: sorted.length > 0 ? (sorted[Math.floor(sorted.length / 2)] ?? null) : null,
            above05: sorted.filter((s) => s >= 0.5).length,
            ok: error == null,
          });
        }
      };
      try {
        const scores = await inner.rerank(_query, documents, signal, (usage) => {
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
