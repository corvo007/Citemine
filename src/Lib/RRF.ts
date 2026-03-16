import type { CandidateEvidence } from "@/Types/Query";

/**
 * Weighted Reciprocal Rank Fusion: score = Σ weight_i / (K + rank)
 * Merges multiple ranked lists, deduping by viewId with score accumulation.
 * When no weights are provided, all lists are weighted equally (weight=1).
 */
export function rrfFuse(candidateLists: CandidateEvidence[][], k: number, weights?: number[]): CandidateEvidence[] {
  const scoreMap = new Map<string, { candidate: CandidateEvidence; score: number }>();

  for (const [listIdx, list] of candidateLists.entries()) {
    const w = weights != null && weights[listIdx] != null ? weights[listIdx] : 1;
    for (const candidate of list) {
      const key = candidate.viewId;
      const rrfIncrement = w / (k + candidate.rank);

      const existing = scoreMap.get(key);
      if (existing !== undefined) {
        existing.score += rrfIncrement;
        // Keep the representative with the highest single-strategy rank
        if (rrfIncrement > 1 / (k + existing.candidate.rank)) {
          existing.candidate = candidate;
        }
      } else {
        scoreMap.set(key, {
          candidate: { ...candidate, rrfScore: rrfIncrement },
          score: rrfIncrement,
        });
      }
    }
  }

  return Array.from(scoreMap.values())
    .sort((a, b) => b.score - a.score)
    .map((entry) => ({ ...entry.candidate, rrfScore: entry.score }));
}
