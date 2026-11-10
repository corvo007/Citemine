/**
 * Scoring math for online paper ranking (search online → rank candidates → acquire top ones).
 *
 * Pure functions only: no provider calls, no settings, no I/O. `Services/Library/Operations.ts`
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
import { InternalError } from "@/Lib/ApiError";

/** Max quality contribution, in logits: two logits for a perfect Q1 or a heavily cited paper. */
export const QUALITY_WEIGHT = 2.0;
/** Relevance above this counts as this: past it the reranker only rewards repeating the question's words. */
const RELEVANCE_CEILING = 0.99;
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

/** A work joins the co-citation path when at least this share of the candidates with known references cite it. */
const CO_CITATION_SHARE = 0.25;
/** How many works rank on the co-citation path: they take acquisition slots, so classic-first allows more. */
const CO_CITATION_LIMIT: Record<LiteraturePreference, number> = { balanced: 3, classic: 5, recent: 3 };
/** Recent-first: the most co-cited works checked for their year, the recent ones among them taking the path. */
const CO_CITATION_RECENT_POOL = 15;

export interface CoCitationPlan {
  /** At most this many works take ranks on the path. */
  limit: number;
  /** How many of the most co-cited works to look at before keeping `limit` of them. */
  pool: number;
  /** Only works published in or after this year join the path; null for any year. */
  sinceYear: number | null;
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
/** Reciprocal-rank constant for fusing the two paths, as in local retrieval. */
const RANK_FUSION_K = 60;

/** One candidate's reference list, with the candidate's publication year (null when unknown). */
export interface CitingList {
  year: number | null;
  refs: readonly string[];
}

/**
 * The co-citation path: the works a candidate pool cites most often, most cited first. A field's
 * landmark papers predate its later vocabulary or coined their own terms (Hodi 2010 says ipilimumab,
 * not checkpoint inhibitor; Granovetter 1973 says weak ties), so neither key phrases nor the reranker
 * find them, while a quarter to half of the pool cites them (11-09 check across 15 fields,
 * docs/reports/2026-11-09-cross-discipline-spot-check.md).
 *
 * The share counts only the candidates that could cite the work: those published no earlier than the
 * first candidate citing it, plus those of unknown year. A recent landmark is cited by the candidates
 * after it, not by the older half of the pool (DeepSeek-R1, 39 of 149 needed, 11-10). An old work's
 * share hardly changes, and the path still ranks by how many candidates cite a work, so the works
 * that passed over the whole pool keep their places.
 *
 * Null when too few candidates have known references to tell, so another source can be asked; empty
 * when no work is cited that widely. `firstCitedSince` keeps only works no candidate before that year
 * cites, the ones that can be that recent.
 */
export function rankByCoCitation(
  lists: readonly CitingList[],
  limit: number,
  firstCitedSince: number | null = null,
): { id: string; citedBy: number; of: number }[] | null {
  const citing = lists.filter((list) => list.refs.length > 0);
  if (citing.length < CO_CITATION_MIN_CITING) return null;
  const works = new Map<string, { citedBy: number; firstCited: number | null }>();
  for (const { year, refs } of citing) {
    for (const id of new Set(refs)) {
      const work = works.get(id) ?? { citedBy: 0, firstCited: null };
      work.citedBy += 1;
      if (year != null && (work.firstCited == null || year < work.firstCited)) work.firstCited = year;
      works.set(id, work);
    }
  }
  const couldCite = new Map<number, number>();
  const candidatesSince = (year: number | null): number => {
    if (year == null) return citing.length;
    const known = couldCite.get(year);
    if (known != null) return known;
    const count = citing.filter((list) => list.year == null || list.year >= year).length;
    couldCite.set(year, count);
    return count;
  };
  return [...works.entries()]
    .flatMap(([id, work]) => {
      if (firstCitedSince != null && (work.firstCited == null || work.firstCited < firstCitedSince)) return [];
      const of = candidatesSince(work.firstCited);
      return of >= CO_CITATION_MIN_CITING && work.citedBy >= Math.ceil(of * CO_CITATION_SHARE)
        ? [{ id, citedBy: work.citedBy, of }]
        : [];
    })
    .sort((a, b) => b.citedBy - a.citedBy)
    .slice(0, limit);
}

/**
 * Mix the relevance order with the co-citation path by reciprocal ranks: the reranker judges whether a
 * title and abstract answer the question and scores landmark papers low (Takahashi 2006 0.35 for
 * induced pluripotent stem cells), so the path ranks them on its own instead of inflating that score.
 * Not `rrfFuse` from local retrieval, which merges passage lists with top-rank bonuses tuned there.
 */
export function fuseRankPaths<T>(relevanceOrder: readonly T[], coCitationRank: (item: T) => number | undefined): T[] {
  return relevanceOrder
    .map((item, i) => {
      const path = coCitationRank(item);
      return { item, score: 1 / (RANK_FUSION_K + i + 1) + (path != null ? 1 / (RANK_FUSION_K + path) : 0) };
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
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
