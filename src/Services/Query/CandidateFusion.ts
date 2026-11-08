import { effectiveScore } from "@/Services/Query/Evidence";
import type { CandidateEvidence } from "@/Types/Query";

const MAX_PER_WORK = 2;

/** Pre-reranker dedup: pick the highest-scoring view per objectId */
export function bestViewPerObject(candidates: CandidateEvidence[]): CandidateEvidence[] {
  const best = new Map<string, CandidateEvidence>();
  for (const c of candidates) {
    const existing = best.get(c.objectId);
    if (existing === undefined || effectiveScore(c) > effectiveScore(existing)) {
      best.set(c.objectId, c);
    }
  }
  return Array.from(best.values());
}

/**
 * Merge local + online candidates, dedup by objectId (matches ctxId(objectId) citation IDs),
 * sort by best score, and apply per-work diversity cap.
 */
export function fuseCandidates(...lists: CandidateEvidence[][]): CandidateEvidence[] {
  const map = new Map<string, CandidateEvidence>();

  for (const list of lists) {
    for (const c of list) {
      const existing = map.get(c.objectId);
      if (existing === undefined || effectiveScore(c) > effectiveScore(existing)) {
        map.set(c.objectId, c);
      }
    }
  }

  const sorted = Array.from(map.values()).sort((a, b) => effectiveScore(b) - effectiveScore(a));
  // Per-work diversity cap: no single paper dominates the evidence list
  return capPerWork(sorted, MAX_PER_WORK);
}

/** Keep at most `max` candidates per paper, in the given (best-first) order. */
export function capPerWork(candidates: CandidateEvidence[], max: number): CandidateEvidence[] {
  const result: CandidateEvidence[] = [];
  const workCount = new Map<string, number>();
  for (const c of candidates) {
    const count = workCount.get(c.workId) ?? 0;
    if (count >= max) continue;
    workCount.set(c.workId, count + 1);
    result.push(c);
  }
  return result;
}

/**
 * The first `size` candidates, with every candidate of a `cited` paper kept: each one takes the place
 * of the lowest-ranked uncited one. Order is kept; with nothing cited this is `slice(0, size)`.
 */
export function keepCitedPapers(
  candidates: CandidateEvidence[],
  cited: ReadonlySet<string>,
  size: number,
): CandidateEvidence[] {
  if (cited.size === 0) return candidates.slice(0, size);
  const citedOnes = candidates.filter((c) => cited.has(c.workId)).slice(0, size);
  const others = candidates.filter((c) => !cited.has(c.workId)).slice(0, size - citedOnes.length);
  const kept = new Set([...citedOnes, ...others]);
  return candidates.filter((c) => kept.has(c));
}
