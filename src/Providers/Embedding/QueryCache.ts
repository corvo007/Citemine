import { BoundedMap } from "@/Lib/Concurrency/BoundedMap";
import { embeddingQueryInstruction } from "@/Lib/Models/EmbeddingInput";
import type { EmbeddingConfig } from "@/Types/Settings";
import type { EmbeddingProvider } from "./Types";

/** Bounded LRU cache for query embeddings: 1024 × 4096 float32 ≈ 16 MB worst case. */
const QUERY_CACHE_MAX_ENTRIES = 1024;
const queryVectorCache = new BoundedMap<string, Float32Array>(QUERY_CACHE_MAX_ENTRIES);

function cacheKey(config: EmbeddingConfig, text: string): string {
  return [
    config.provider,
    config.baseUrl.trim().replace(/\/+$/, ""),
    config.model,
    String(config.dimensions),
    String(config.maxInputChars),
    embeddingQueryInstruction(config),
    text,
  ].join("\0");
}

/**
 * Cache query-mode embeddings across searches and DR tool calls.
 *
 * A query vector depends only on `(provider, endpoint, model, dimensions, maxInputChars, queryInstruction, text)`
 * and never invalidates when papers are ingested into the library, so repeated or overlapping searches avoid
 * redundant remote embedding round-trips. Document-mode embeddings bypass the cache.
 */
export function cachedQueryEmbedding(inner: EmbeddingProvider, config: EmbeddingConfig): EmbeddingProvider {
  return {
    supportsVisual: inner.supportsVisual,
    async embedBatch(texts, mode, signal, onUsage) {
      if (mode !== "query" || texts.length === 0) {
        return inner.embedBatch(texts, mode, signal, onUsage);
      }

      const resolved = new Array<number[] | undefined>(texts.length);
      const missingTexts: string[] = [];
      const missingKeys: string[] = [];
      const missingByKey = new Map<string, number[]>();

      for (let i = 0; i < texts.length; i++) {
        const text = texts[i];
        if (text == null) continue;
        const key = cacheKey(config, text);
        const cached = queryVectorCache.get(key);
        if (cached != null) {
          resolved[i] = Array.from(cached);
          continue;
        }
        const indices = missingByKey.get(key);
        if (indices != null) {
          indices.push(i);
        } else {
          missingByKey.set(key, [i]);
          missingTexts.push(text);
          missingKeys.push(key);
        }
      }

      if (missingTexts.length > 0) {
        const fetched = await inner.embedBatch(missingTexts, "query", signal, onUsage);
        for (let m = 0; m < missingTexts.length; m++) {
          const vector = fetched[m];
          const key = missingKeys[m];
          if (vector == null || key == null) continue;
          const packed = Float32Array.from(vector);
          queryVectorCache.set(key, packed);
          const indices = missingByKey.get(key) ?? [];
          for (const idx of indices) resolved[idx] = Array.from(packed);
        }
      }

      return resolved.map((vec) => vec ?? []);
    },
    ...(inner.embedVisual != null && {
      embedVisual(text: string, imagePath: string, signal?: AbortSignal) {
        if (inner.embedVisual == null) throw new Error("Visual embedding is not supported by this provider");
        return inner.embedVisual(text, imagePath, signal);
      },
    }),
  };
}
