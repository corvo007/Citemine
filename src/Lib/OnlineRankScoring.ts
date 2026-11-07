/**
 * Scoring math for online paper ranking (search online → rank candidates → acquire top ones).
 *
 * Pure functions only: no provider calls, no settings, no I/O. `Services/Library/Operations.ts`
 * orchestrates the reranker calls and feeds the raw probabilities in here.
 *
 * Score model: `score = logit(p) + gate(p) × QUALITY_WEIGHT × quality`, where `p` is the
 * reranker's raw relevance probability. Logit space keeps saturated probabilities apart
 * (0.998 vs 0.82 is 4.7 logits, not 0.18), and the gate keeps bibliometric quality from lifting
 * papers the reranker did not find relevant. Nothing is normalised against the pool: a pool of
 * noise stays noise instead of its best member becoming 1.0.
 */

import { z } from "zod";
import type { QueryPlan } from "@/Types/Query";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { InternalError } from "@/Lib/ApiError";

/** Max quality contribution, in logits: one logit of tie-break for a perfect Q1 paper. */
export const QUALITY_WEIGHT = 1.0;
/** Papers whose best raw reranker probability is below this are not worth downloading. */
export const ONLINE_RELEVANCE_FLOOR = 0.15;
/** Quality bonus is zero at or below this probability … */
const GATE_START = 0.5;
/** … and full at or above this one. */
const GATE_FULL = 0.75;
/** Keeps logit finite for probabilities a provider rounds to exactly 0 or 1. */
const PROBABILITY_EPSILON = 1e-5;
/** Citations per year that saturate the velocity norm. */
const CITATION_VELOCITY_SATURATION = 50;
/** Impact factor that saturates the IF norm. */
const IMPACT_FACTOR_SATURATION = 30;

/** Quartile → normalized score [0, 1] */
const QUARTILE_NORM: Record<string, number> = { Q1: 1.0, Q2: 0.75, Q3: 0.5, Q4: 0.25 };

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Log-odds of a probability, clamped away from 0 and 1 so it stays finite. */
export function logit(p: number): number {
  const c = clamp(p, PROBABILITY_EPSILON, 1 - PROBABILITY_EPSILON);
  return Math.log(c / (1 - c));
}

/** How much of the quality bonus a paper earns: 0 at p ≤ 0.5, rising linearly to 1 at p ≥ 0.75. */
export function relevanceGate(p: number): number {
  return clamp((p - GATE_START) / (GATE_FULL - GATE_START), 0, 1);
}

/** Combined rank score in logit space: relevance plus a gated quality tie-break. */
export function combinedRankScore(p: number, quality: number): number {
  return logit(p) + relevanceGate(p) * QUALITY_WEIGHT * quality;
}

/**
 * Citations per year of age on a log scale, saturating at 50/yr. Unit-free: a 2025 trial with 2
 * citations is judged by its own pace, not against a 4,000-citation review in the same pool.
 * Unknown year counts as one year old.
 */
export function citationVelocityNorm(citations: number | null, year: number | null, currentYear: number): number {
  if (citations == null) return 0;
  const ageYears = year == null ? 1 : Math.max(1, currentYear - year + 1);
  return Math.min(1, Math.log(1 + citations / ageYears) / Math.log(1 + CITATION_VELOCITY_SATURATION));
}

/** Impact factor on a log scale, saturating at 30. */
export function impactFactorNorm(impactFactor: number | null): number {
  if (impactFactor == null) return 0;
  return Math.min(1, Math.log(1 + impactFactor) / Math.log(1 + IMPACT_FACTOR_SATURATION));
}

/**
 * Bibliometric quality in [0, 1]: quartile (50%) + citation velocity (30%) + impact factor (20%).
 *
 * Preprints (arXiv, bioRxiv, SSRN etc.) have no journal metrics; without a floor they always
 * score 0 and lose to any published paper regardless of relevance. The 0.3 floor puts them on par
 * with a Q4 journal and lets the reranker decide.
 */
export function paperQualityScore(p: NormalizedPaper, currentYear: number): number {
  const q = QUARTILE_NORM[p.quality?.sciQuartile ?? ""] ?? 0;
  const raw =
    0.5 * q +
    0.3 * citationVelocityNorm(p.citationCount, p.year, currentYear) +
    0.2 * impactFactorNorm(p.quality?.impactFactor ?? null);
  if (raw === 0 && p.paperType === "preprint") return 0.3;
  return raw;
}

/** Trim, drop empty strings, and de-duplicate ignoring case and whitespace runs; order is kept. */
export function dedupeQueries(queries: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of queries) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    const key = trimmed.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * The single query the reranker scores candidates against for a planner-built plan.
 *
 * Rewrite 0 is the planner's faithful complete English rendering of the question; the later
 * rewrites are deliberately lossy recall routes and must not be scored against, so a paper
 * matching one short rewrite cannot outrank one matching the whole question. Falls back to the
 * cleaned question when the plan carries no rewrites.
 */
export function rerankQueriesFor(plan: QueryPlan): string[] {
  const first = plan.rewrites[0]?.trim() ?? "";
  return [first.length > 0 ? first : plan.cleanedQuestion.trim()];
}

/**
 * Per-document max over several queries' score arrays. Every array must be aligned with the
 * document list; a length mismatch means the provider dropped or reordered documents.
 */
export function maxRelevancePerDocument(
  scoresPerQuery: readonly (readonly number[])[],
  documentCount: number,
): number[] {
  if (scoresPerQuery.length === 0) throw new InternalError("maxRelevancePerDocument needs at least one query's scores");
  for (const scores of scoresPerQuery) {
    if (scores.length !== documentCount) {
      throw new InternalError(`Reranker returned ${scores.length} scores for ${documentCount} documents`);
    }
  }
  const result: number[] = [];
  for (let i = 0; i < documentCount; i++) {
    let best = Number.NEGATIVE_INFINITY;
    for (const scores of scoresPerQuery) best = Math.max(best, scores[i] ?? 0);
    result.push(best);
  }
  return result;
}

export const scoreSummarySchema = z.object({
  min: z.number(),
  median: z.number(),
  max: z.number(),
});
export type ScoreSummary = z.infer<typeof scoreSummarySchema>;

/** min / median / max of a score list; all zero for an empty list. */
export function summarizeScores(scores: readonly number[]): ScoreSummary {
  const sorted = [...scores].sort((a, b) => b - a);
  return {
    max: sorted[0] ?? 0,
    median: sorted[Math.floor(sorted.length / 2)] ?? 0,
    min: sorted[sorted.length - 1] ?? 0,
  };
}

/**
 * Which candidates deserve enrichment when the pool exceeds the cap: provider consensus first
 * (a paper several sources returned is likelier on-topic), then recency, then citations. Raw
 * citations alone would starve every new trial of its abstract and journal data.
 */
export function compareEnrichPriority(a: NormalizedPaper, b: NormalizedPaper): number {
  const consensus = (b.sources?.length ?? 0) - (a.sources?.length ?? 0);
  if (consensus !== 0) return consensus;
  if (a.year !== b.year) {
    if (a.year == null) return 1;
    if (b.year == null) return -1;
    return b.year - a.year;
  }
  return (b.citationCount ?? 0) - (a.citationCount ?? 0);
}
