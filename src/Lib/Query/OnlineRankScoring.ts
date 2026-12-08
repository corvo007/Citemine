/**
 * Scoring math for online paper ranking (search online → rank candidates → acquire top ones).
 *
 * Pure functions only: no provider calls, no settings, no I/O. `Services/Online/CandidateSearch.ts`
 * orchestrates the reranker calls and feeds the raw probabilities in here.
 *
 * Score model: `score = logit(min(p, RELEVANCE_CEILING)) + gate(p) × QUALITY_WEIGHT × quality`,
 * where `p` is the reranker's raw relevance probability. Logit space keeps saturated probabilities
 * apart (0.998 vs 0.82 is 4.7 logits, not 0.18), and the gate keeps bibliometric quality from
 * lifting papers the reranker did not find relevant. Nothing is normalised against the pool: a pool
 * of noise stays noise instead of its best member becoming 1.0.
 *
 * 11-09 (docs/reports/2026-11-09-cross-discipline-spot-check.md): above 0.99 the reranker only
 * separates titles that repeat the question's words, so with weight 1 a 2025 conference abstract
 * with no citations outranked EMPEROR-Preserved (NEJM, 5,182 citations) and RAG papers with
 * thousands of citations ranked 68th. The ceiling, a weight of 2 and citations counting on their
 * own let impact decide among papers that are all on topic.
 */

import { z } from "zod";
import type { LiteraturePreference, QueryPlan } from "@/Types/Query";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { InternalError } from "@/Lib/Errors/ApiError";

/** Max quality contribution, in logits: two logits for a perfect Q1 or a heavily cited paper. */
export const QUALITY_WEIGHT = 2.0;
/** Relevance above this counts as this: past it the reranker only rewards repeating the question's words. */
const RELEVANCE_CEILING = 0.99;
/** Papers whose best raw reranker probability is below this are not worth downloading. */
export const ONLINE_RELEVANCE_FLOOR = 0.15;
/**
 * Candidates past the acquisition list are listed by their abstracts from this probability up (user,
 * 11-15). On the obesity–testosterone question titles stayed on topic down to about 0.6 and drifted
 * off below it; 49 hybrid runs of 11-07 kept a median 24 such candidates past rank 10
 * (docs/reports/2026-11-15-low-evidence-count-obesity-testosterone.md).
 */
export const ABSTRACT_TAIL_RELEVANCE = 0.5;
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
/** Total citations that saturate the classic-first norm. */
const TOTAL_CITATION_SATURATION = 5000;
/** "Recent" is the last three years, as the planner reads "recent papers" (minYear = year - 3). */
export const RECENT_YEARS = 3;

/** The first year a recent-first search favors. */
export function recentSinceYear(currentYear: number): number {
  return currentYear - RECENT_YEARS;
}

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

/** Combined rank score in logit space: relevance up to its ceiling, plus gated quality. */
export function combinedRankScore(p: number, quality: number): number {
  return logit(Math.min(p, RELEVANCE_CEILING)) + relevanceGate(p) * QUALITY_WEIGHT * quality;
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

/**
 * Total citations on a log scale, saturating at 5,000. Velocity saturates at 50 a year, so a 2005
 * study cited 2,000 times and a 2024 paper cited 100 times both score 1 on it; classics differ here.
 */
export function totalCitationNorm(citations: number | null): number {
  if (citations == null) return 0;
  return Math.min(1, Math.log(1 + citations) / Math.log(1 + TOTAL_CITATION_SATURATION));
}

/** Impact factor on a log scale, saturating at 30. */
export function impactFactorNorm(impactFactor: number | null): number {
  if (impactFactor == null) return 0;
  return Math.min(1, Math.log(1 + impactFactor) / Math.log(1 + IMPACT_FACTOR_SATURATION));
}

/**
 * Bibliometric quality in [0, 1]: quartile (50%) + citation velocity (30%) + impact factor (20%),
 * or the citation velocity alone when that is higher, so a conference paper, preprint or report
 * with no journal metrics still counts its citations in full.
 *
 * Preprints (arXiv, bioRxiv, SSRN etc.) have no journal metrics; without a floor they always
 * score 0 and lose to any published paper regardless of relevance. The 0.3 floor puts them on par
 * with a Q4 journal and lets the reranker decide.
 *
 * Classic-first counts total citations instead of their pace; recent-first gives the bonus only to
 * papers from the last three years, so older ones compete on relevance alone.
 */
export function paperQualityScore(
  p: NormalizedPaper,
  currentYear: number,
  preference: LiteraturePreference = "balanced",
): number {
  // A retracted work's citations are not standing: Mehra 2020 (Lancet, hydroxychloroquine) has 1,257.
  if (p.isRetracted) return 0;
  if (preference === "recent" && (p.year == null || p.year < recentSinceYear(currentYear))) return 0;
  const q = QUARTILE_NORM[p.quality?.sciQuartile ?? ""] ?? 0;
  const citations =
    preference === "classic"
      ? totalCitationNorm(p.citationCount)
      : citationVelocityNorm(p.citationCount, p.year, currentYear);
  const raw = 0.5 * q + 0.3 * citations + 0.2 * impactFactorNorm(p.quality?.impactFactor ?? null);
  return Math.max(raw, citations, p.paperType === "preprint" ? 0.3 : 0);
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
 * A work joins the co-citation path when enough candidates with known references cite it: at least this
 * share of them (but never fewer than the floor), and at least this fraction of what the most co-cited
 * work gets. A fixed quarter found nothing in 3 of 15 fields' pools, where the landmarks are cited by
 * 10 to 20% of a broad pool (12-08, docs/reports/2026-12-08-cocitation-methods-comparison.md).
 */
const CO_CITATION_SHARE = 0.05;
const CO_CITATION_MIN_CITED_BY = 8;
const CO_CITATION_TOP_FRACTION = 0.6;
/**
 * How many co-cited works a search acquires beyond the relevance track's quota (11-10: a track of their
 * own, not the first relevance slots); classic-first takes more of a field's landmarks.
 */
const CO_CITATION_LIMIT: Record<LiteraturePreference, number> = { balanced: 3, classic: 5, recent: 3 };
/** Recent-first: the most co-cited works checked for their year, the recent ones among them taking the path. */
const CO_CITATION_RECENT_POOL = 15;

export interface CoCitationPlan {
  /** At most this many works on the path, acquired beyond the relevance track's quota. */
  limit: number;
  /** How many of the most co-cited works to look at before keeping `limit` of them. */
  pool: number;
  /** Only works published in or after this year join the path; null for any year. */
  sinceYear: number | null;
  /**
   * When true, only works absent from the candidate pool/library count toward `limit` (used by DR
   * pre-writing recall so already-ingested landmarks do not consume recall slots). When false or
   * omitted, both in-pool and newly added works count toward `limit` (used by quick search so
   * low-ranked in-pool classics still surface on the co-citation track).
   */
  missingOnly?: boolean;
}

/**
 * Recent-first keeps the path but only for works of the last three years: a field's recent landmark
 * is co-cited as widely as its old one, and without the path DeepSeek-R1 fell from #1 to #27 (11-10,
 * docs/plans/2026-11-10-classic-vs-recent-preference.md).
 */
export function coCitationPlan(preference: LiteraturePreference, currentYear: number): CoCitationPlan {
  const limit = CO_CITATION_LIMIT[preference];
  return preference === "recent"
    ? { limit, pool: CO_CITATION_RECENT_POOL, sinceYear: recentSinceYear(currentYear) }
    : { limit, pool: limit, sinceYear: null };
}
/** Fewer candidates with known references than this say too little about what a field cites. */
const CO_CITATION_MIN_CITING = 20;

/**
 * The co-citation path: the works a candidate pool cites most often, most cited first. A field's
 * landmark papers predate its later vocabulary or coined their own terms (Hodi 2010 says ipilimumab,
 * not checkpoint inhibitor; Granovetter 1973 says weak ties), so neither key phrases nor the reranker
 * find them, while a tenth to half of the pool cites them (11-09 check across 15 fields,
 * docs/reports/2026-11-09-cross-discipline-spot-check.md). Null when too few candidates have known
 * references to tell, so another source can be asked; empty when no work is cited that widely.
 */
export function rankByCoCitation(
  referenceLists: readonly (readonly string[])[],
  limit: number,
): { id: string; citedBy: number }[] | null {
  const citing = referenceLists.filter((refs) => refs.length > 0);
  if (citing.length < CO_CITATION_MIN_CITING) return null;
  const counts = new Map<string, number>();
  for (const refs of citing) for (const id of new Set(refs)) counts.set(id, (counts.get(id) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked[0]?.[1] ?? 0;
  const needed = Math.max(
    CO_CITATION_MIN_CITED_BY,
    Math.ceil(citing.length * CO_CITATION_SHARE),
    Math.ceil(top * CO_CITATION_TOP_FRACTION),
  );
  return ranked
    .filter(([, citedBy]) => citedBy >= needed)
    .slice(0, limit)
    .map(([id, citedBy]) => ({ id, citedBy }));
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
