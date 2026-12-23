import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import type { EmbeddingConfig } from "@/Types/Settings";

/**
 * One request limiter per embedding endpoint, shared by every provider instance and caller in the
 * process. `concurrency` therefore bounds the requests in flight to that endpoint, not the requests
 * of one embedBatch call: eight parallel ingestions each running four requests sent SiliconFlow 32
 * at once, and three of them timed out on the response body in the 10-24 BNCT E2E.
 *
 * A search's query embedding has its own limiter, so it never queues behind passages being
 * ingested: in the 11-07 online runs, which overlapped other searches ingesting papers, it took
 * 6.0 s median against 0.3 s in local runs.
 */
const limiters = new Map<string, Semaphore>();

export function embeddingRequestLimiter(
  config: EmbeddingConfig,
  concurrency: number,
  mode: "query" | "document",
): Semaphore {
  const key = `${config.baseUrl}|${config.model}|${mode}`;
  const existing = limiters.get(key);
  if (existing != null) {
    if (concurrency > existing.max) existing.resize(concurrency);
    return existing;
  }
  const created = new Semaphore(concurrency);
  limiters.set(key, created);
  return created;
}
