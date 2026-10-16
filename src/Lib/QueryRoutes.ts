import type { CandidateEvidence } from "@/Types/Query";

/** Identical trimmed queries share a route; distinct reformulations retain independent votes. */
export function uniqueQueryTexts(queries: string[]): string[] {
  return [...new Set(queries.map((query) => query.trim()).filter((query) => query.length > 0))];
}

/** Multiple vector parts of one view contribute only once to a single query route. */
export function uniqueRouteCandidates(candidates: CandidateEvidence[]): CandidateEvidence[] {
  const seen = new Set<string>();
  return candidates
    .filter((candidate) => {
      if (seen.has(candidate.viewId)) return false;
      seen.add(candidate.viewId);
      return true;
    })
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}
