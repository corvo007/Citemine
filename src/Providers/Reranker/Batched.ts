import pMap from "p-map";
import { InternalError } from "@/Lib/Errors/ApiError";
import { DEFAULT_RERANKER_CONCURRENCY } from "./RequestLimiter";
import type { RerankerProvider } from "./Types";

/** Keep batches below provider timeouts and distribute across parallel workers; cross-encoder scores are per pair. */
export const RERANK_BATCH_SIZE = 32;

export interface BatchedRerankOptions {
  concurrency?: number;
  batchSize?: number;
  signal?: AbortSignal;
}

export interface BatchedRerankResult {
  perQuery: number[][];
  inputTokens: number;
  usageKnownBatches: number;
  usageTotalBatches: number;
}

export interface SingleQueryBatchedRerankResult {
  scores: number[];
  inputTokens: number;
  usageKnownBatches: number;
  usageTotalBatches: number;
}

/**
 * Score one or more queries against `documents` in fixed-size chunks across a single bounded concurrency pool.
 * Preserves exact query and document ordering while letting pointwise cross-encoders fan out across workers.
 */
export async function rerankQueriesBatched(
  provider: RerankerProvider,
  queries: readonly string[],
  documents: readonly string[],
  options: BatchedRerankOptions = {},
): Promise<BatchedRerankResult> {
  if (queries.length === 0 || documents.length === 0) {
    return {
      perQuery: queries.map(() => []),
      inputTokens: 0,
      usageKnownBatches: 0,
      usageTotalBatches: 0,
    };
  }

  const batchSize = options.batchSize ?? RERANK_BATCH_SIZE;
  const concurrency = options.concurrency ?? DEFAULT_RERANKER_CONCURRENCY;
  const { signal } = options;

  const batches: string[][] = [];
  for (let i = 0; i < documents.length; i += batchSize) {
    batches.push(documents.slice(i, i + batchSize));
  }

  const tasks: Array<{ queryIdx: number; batchIdx: number; query: string; batch: string[] }> = [];
  for (const [queryIdx, query] of queries.entries()) {
    for (const [batchIdx, batch] of batches.entries()) {
      tasks.push({ queryIdx, batchIdx, query, batch });
    }
  }

  let inputTokens = 0;
  let usageKnownBatches = 0;

  const batchOutputs = await pMap(
    tasks,
    async (task) => {
      signal?.throwIfAborted();
      const values = await provider.rerank(task.query, task.batch, signal, (usage) => {
        inputTokens += usage.inputTokens;
        usageKnownBatches++;
      });
      if (values.length !== task.batch.length || values.some((value) => !Number.isFinite(value))) {
        throw new InternalError("Reranker returned incomplete or non-finite batch scores");
      }
      return values;
    },
    { concurrency, signal },
  );
  signal?.throwIfAborted();

  const perQuery: number[][] = Array.from({ length: queries.length }, () => []);
  for (const [i, task] of tasks.entries()) {
    const out = batchOutputs[i];
    const target = perQuery[task.queryIdx];
    if (out != null && target != null) {
      target.push(...out);
    }
  }

  return {
    perQuery,
    inputTokens,
    usageKnownBatches,
    usageTotalBatches: tasks.length,
  };
}

/** Single-query convenience wrapper around `rerankQueriesBatched`. */
export async function rerankDocumentsBatched(
  provider: RerankerProvider,
  query: string,
  documents: readonly string[],
  options: BatchedRerankOptions = {},
): Promise<SingleQueryBatchedRerankResult> {
  const result = await rerankQueriesBatched(provider, [query], documents, options);
  return {
    scores: result.perQuery[0] ?? [],
    inputTokens: result.inputTokens,
    usageKnownBatches: result.usageKnownBatches,
    usageTotalBatches: result.usageTotalBatches,
  };
}
