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
