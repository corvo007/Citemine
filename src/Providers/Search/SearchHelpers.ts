import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

/**
 * Strict → relaxed queries, run sequentially: strict hits keep the top ranks and a relaxed
 * level is requested only when fewer than `limit` results remain to fill.
 */
export async function cascadeSearch<T>(
  queries: string[],
  run: (query: string) => Promise<T[]>,
  limit: number,
  key: (item: T) => string,
): Promise<T[]> {
  const results: T[] = [];
  const seen = new Set<string>();
  for (const [i, query] of queries.entries()) {
    if (results.length >= limit) break;
    const before = results.length;
    for (const item of await run(query)) {
      if (results.length >= limit) break;
      if (seen.has(key(item))) continue;
      seen.add(key(item));
      results.push(item);
    }
    if (i > 0 && results.length > before)
      log.info({ module: "Search" }, `Structured query relaxed ${i} step(s), +${results.length - before}: ${query}`);
  }
  return results;
}

/** Dual search: run structured + plain queries concurrently, merge and normalize results. */
export async function dualSearchHelper<T>(
  structured: () => Promise<T[]>,
  plain: () => Promise<T[]>,
  normalize: (item: T) => NormalizedPaper,
): Promise<NormalizedPaper[]> {
  const [r1, r2] = await Promise.allSettled([structured(), plain()]);
  for (const r of [r1, r2]) {
    if (r.status === "rejected") {
      const reason: unknown = r.reason;
      if (typeof reason === "object" && reason != null && "name" in reason && reason.name === "AbortError")
        throw reason;
    }
  }
  const papers: NormalizedPaper[] = [];
  if (r1.status === "fulfilled") papers.push(...r1.value.map(normalize));
  else log.warn({ module: "Search" }, `Structured query failed: ${r1.reason}`);
  if (r2.status === "fulfilled") papers.push(...r2.value.map(normalize));
  else log.warn({ module: "Search" }, `Plain query failed: ${r2.reason}`);
  return papers;
}
