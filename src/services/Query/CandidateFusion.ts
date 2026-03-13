import type { CandidateEvidence } from "@/Types/Query";

/**
 * Merge local + online candidates, dedup by objectId, sort by best score.
 * Phase 3: local only. Phase 5 extends with online.
 */
export function fuseCandidates(...lists: CandidateEvidence[][]): CandidateEvidence[] {
  const map = new Map<string, CandidateEvidence>();

  for (const list of lists) {
    for (const c of list) {
      const existing = map.get(c.objectId);
      if (existing === undefined || bestScore(c) > bestScore(existing)) {
        map.set(c.objectId, c);
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => bestScore(b) - bestScore(a));
}

function bestScore(c: CandidateEvidence): number {
  return c.rerankScore ?? c.rrfScore;
}
