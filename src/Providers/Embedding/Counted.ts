import { errorKind, recordProviderAttempt, track } from "@/Lib/Telemetry/Telemetry";
import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./Types";

/**
 * Every embedding call counted for telemetry: how many texts, how long, how many tokens, and the error.
 * Wrapped once in the factory, so each provider stays as it is.
 */
export function countedEmbedding(inner: EmbeddingProvider, config: EmbeddingConfig): EmbeddingProvider {
  const name = `${config.provider}:${config.model}`;
  const record = (kind: string, count: number, started: number, error: unknown, tokens: number | null) => {
    const durationMs = Date.now() - started;
    const cancelled = error instanceof Error && error.name === "AbortError";
    if (cancelled) return;
    recordProviderAttempt("embedding", name, { ok: error == null, durationMs, error });
    track("embedding_call", {
      kind,
      provider: config.provider,
      model: config.model,
      base_url: config.baseUrl,
      dimensions: config.dimensions,
      texts: count,
      input_tokens: tokens,
      duration_ms: durationMs,
      outcome: error == null ? "ok" : "error",
      error_kind: error != null ? errorKind(error) : null,
      error_message: error instanceof Error ? error.message : null,
    });
  };
  return {
    supportsVisual: inner.supportsVisual,
    async embedBatch(texts, mode, signal, onUsage) {
      const started = Date.now();
      let tokens: number | null = null;
      try {
        const vectors = await inner.embedBatch(texts, mode, signal, (usage) => {
          tokens = usage.inputTokens;
          onUsage?.(usage);
        });
        record(mode, texts.length, started, null, tokens);
        return vectors;
      } catch (err) {
        record(mode, texts.length, started, err, tokens);
        throw err;
      }
    },
    ...(inner.embedVisual != null && {
      async embedVisual(text: string, imagePath: string, signal?: AbortSignal) {
        const started = Date.now();
        const visual = inner.embedVisual;
        if (visual == null) throw new Error("Visual embedding is not supported by this provider");
        try {
          const vector = await visual.call(inner, text, imagePath, signal);
          record("visual", 1, started, null, null);
          return vector;
        } catch (err) {
          record("visual", 1, started, err, null);
          throw err;
        }
      },
    }),
  };
}
