import type { CandidateEvidence } from "@/Types/Query";

/** Best available score: rerank if present, else RRF */
export function effectiveScore(c: CandidateEvidence): number {
  return c.rerankScore ?? c.rrfScore;
}

/** Human-readable quality tier labels (1=top … 4=low) */
export const TIER_LABELS: Record<number, string> = { 1: "top", 2: "high", 3: "medium", 4: "low" };
