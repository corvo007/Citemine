import { activeRunId, recordRunEmbedding } from "@/Lib/Telemetry/RunAccumulator";
import { recordProviderAttempt } from "@/Lib/Telemetry/Telemetry";
import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./Types";

/**
 * Every embedding call counted for telemetry (`provider_attempts` + per-run accumulator).
 * Wrapped once in the factory, so each provider stays as it is.
 */
export function countedEmbedding(inner: EmbeddingProvider, config: EmbeddingConfig): EmbeddingProvider {
  const name = `${config.provider}:${config.model}`;
  const record = (count: number, started: number, error: unknown, tokens: number | null, runId: string | null) => {
    const durationMs = Date.now() - started;
    const cancelled = error instanceof Error && error.name === "AbortError";
    if (cancelled) return;
    recordProviderAttempt("embedding", name, { ok: error == null, durationMs, error });
    if (runId != null) {
      recordRunEmbedding(runId, { durationMs, texts: count, tokens, ok: error == null });
    }
  };
  return {
    supportsVisual: inner.supportsVisual,
    async embedBatch(texts, mode, signal, onUsage) {
      const started = Date.now();
      const runId = activeRunId();
      let tokens: number | null = null;
      try {
        const vectors = await inner.embedBatch(texts, mode, signal, (usage) => {
          tokens = usage.inputTokens;
          onUsage?.(usage);
        });
        record(texts.length, started, null, tokens, runId);
        return vectors;
      } catch (err) {
        record(texts.length, started, err, tokens, runId);
        throw err;
      }
    },
    ...(inner.embedVisual != null && {
      async embedVisual(text: string, imagePath: string, signal?: AbortSignal) {
        const started = Date.now();
        const runId = activeRunId();
        const visual = inner.embedVisual;
        if (visual == null) throw new Error("Visual embedding is not supported by this provider");
        try {
          const vector = await visual.call(inner, text, imagePath, signal);
          record(1, started, null, null, runId);
          return vector;
        } catch (err) {
          record(1, started, err, null, runId);
          throw err;
        }
      },
    }),
  };
}
