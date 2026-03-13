import type { CandidateEvidence } from "@/Types/Query";

/**
 * Reciprocal Rank Fusion: score = Σ 1/(K + rank)
 * Merges multiple ranked lists, deduping by objectId with score accumulation.
 */
export function rrfFuse(candidateLists: CandidateEvidence[][], k: number): CandidateEvidence[] {
  const scoreMap = new Map<string, { candidate: CandidateEvidence; score: number }>();

  for (const list of candidateLists) {
    for (const candidate of list) {
      const key = candidate.objectId;
      const rrfIncrement = 1 / (k + candidate.rank);

      const existing = scoreMap.get(key);
      if (existing !== undefined) {
        existing.score += rrfIncrement;
        // Keep the representative with the highest single-strategy score
        if (rrfIncrement > 1 / (k + existing.candidate.rank)) {
          existing.candidate = { ...candidate, rrfScore: existing.score };
        } else {
          existing.candidate = { ...existing.candidate, rrfScore: existing.score };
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
