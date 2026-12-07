import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import type { RerankerConfig } from "@/Types/Settings";

/** Default concurrent reranker requests per endpoint (matches embedding's default of 4). */
export const DEFAULT_RERANKER_CONCURRENCY = 4;

const limiters = new Map<string, Semaphore>();

/**
 * One request limiter per reranker endpoint, shared across Quick Search passage batches and
 * parallel Deep Research online candidate rankings so raising single-search concurrency never
 * overwhelms a shared endpoint when multiple DR agents run together.
 */
export function rerankerRequestLimiter(config: RerankerConfig): Semaphore {
  const concurrency = config.concurrency ?? DEFAULT_RERANKER_CONCURRENCY;
  const host = config.baseUrl.trim().replace(/\/+$/, "");
  const key = `${config.provider}|${host}|${config.model}`;
  const existing = limiters.get(key);
  if (existing != null) {
    if (existing.max !== concurrency) existing.resize(concurrency);
    return existing;
  }
  const created = new Semaphore(concurrency);
  limiters.set(key, created);
  return created;
}
