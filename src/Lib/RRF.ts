import type { CandidateEvidence } from "@/Types/Query";

// Top-rank bonus: reward candidates that ranked highly in any retrieval list (qmd pattern)
const RANK_1_BONUS = 0.05;
const RANK_2_3_BONUS = 0.02;

/**
 * Weighted Reciprocal Rank Fusion: score = Σ weight_i / (K + rank)
 * Merges multiple ranked lists, deduping by viewId with score accumulation.
 * When no weights are provided, all lists are weighted equally (weight=1).
 * Applies top-rank bonus: rank-1 in any list gets +0.05, rank-2/3 gets +0.02.
 */
export function rrfFuse(candidateLists: CandidateEvidence[][], k: number, weights?: number[]): CandidateEvidence[] {
  const scoreMap = new Map<
    string,
    { candidate: CandidateEvidence; score: number; incumbentIncrement: number; bestRank: number }
  >();

  for (const [listIdx, list] of candidateLists.entries()) {
    const w = weights != null && weights[listIdx] != null ? weights[listIdx] : 1;
    for (const candidate of list) {
      const key = candidate.viewId;
      const rrfIncrement = w / (k + candidate.rank);

      const existing = scoreMap.get(key);
      if (existing !== undefined) {
        existing.score += rrfIncrement;
        if (candidate.rank < existing.bestRank) existing.bestRank = candidate.rank;
        // Keep the representative with the highest weighted single-strategy contribution
        if (rrfIncrement > existing.incumbentIncrement) {
          existing.candidate = candidate;
          existing.incumbentIncrement = rrfIncrement;
        }
      } else {
        candidate.rrfScore = rrfIncrement; // mutate in-place — avoid object spread
        scoreMap.set(key, {
          candidate,
          score: rrfIncrement,
          incumbentIncrement: rrfIncrement,
          bestRank: candidate.rank,
        });
      }
    }
  }

  // Apply top-rank bonus before final sort
  for (const entry of scoreMap.values()) {
    if (entry.bestRank === 1) entry.score += RANK_1_BONUS;
    else if (entry.bestRank <= 3) entry.score += RANK_2_3_BONUS;
  }

  const sorted = Array.from(scoreMap.values()).sort((a, b) => b.score - a.score);
  for (const entry of sorted) entry.candidate.rrfScore = entry.score;
  return sorted.map((entry) => entry.candidate);
}
