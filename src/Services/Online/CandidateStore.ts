import { type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { randomBytes } from "node:crypto";
import { BoundedMap } from "@/Lib/Concurrency/BoundedMap";

// Lives until daemon restart. search_online / references / similar store results here;
// ingest_papers retrieves by candidateId — no identifier resolution needed.

const candidateStore = new BoundedMap<string, NormalizedPaper>(2000);

/** Cache papers and return candidateId → paper mapping. */
export function cacheCandidates(papers: NormalizedPaper[]): Map<string, NormalizedPaper> {
  const result = new Map<string, NormalizedPaper>();
  for (const p of papers) {
    const id = `cand-${randomBytes(4).toString("hex")}`;
    candidateStore.set(id, p);
    result.set(id, p);
  }
  return result;
}

/** Retrieve cached NormalizedPaper by candidateId. */
export function getCachedCandidate(id: string): NormalizedPaper | undefined {
  return candidateStore.get(id);
}
