import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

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
