import { type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import type { LiteraturePreference } from "@/Types/Query";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { InternalError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { log } from "@/Lib/Logger";
import { getRerankerProvider } from "@/Services/ProviderInstances";
import { getSettings } from "@/Services/Settings";
import { rerankQueriesBatched } from "@/Providers/Reranker/Batched";
import { DEFAULT_RERANKER_CONCURRENCY } from "@/Providers/Reranker/RequestLimiter";
import {
  combinedRankScore,
  dedupeQueries,
  maxRelevancePerDocument,
  paperQualityScore,
  summarizeScores,
} from "@/Lib/Query/OnlineRankScoring";

// ── Paper ranking (relevance + quality) ─────────────────────

export interface RankedScoreEntry {
  paper: NormalizedPaper;
  /** Raw reranker probability [0, 1], the max over the scored queries; null when reranker unavailable */
  relevanceScore: number | null;
  /** paperQualityScore output [0, 1] */
  qualityScore: number;
  /**
   * In logit space: `logit(min(relevance, ceiling)) + gate(relevance) × QUALITY_WEIGHT × quality`
   * (see `Lib/Query/OnlineRankScoring.ts`), or qualityScore alone if no reranker.
   */
  finalScore: number;
  /** 1-based rank in the FULL sorted list */
  rankPosition: number;
  /** 1-based rank on the co-citation path, for the trace; null when the paper is not on it */
  coCitationRank: number | null;
}

/**
 * Rank papers by combined relevance (reranker) + quality (bibliometric).
 *
 * Each query is scored separately against `title. abstract` and a paper keeps its best
 * probability, so a list of search angles is OR-combined without the reranker ever seeing a
 * joined prompt. Falls back to quality-only if the reranker fails (never on abort).
 *
 * Optional `onScored` callback receives the per-paper score breakdown after sort. The co-citation path
 * (`Services/Online/CoCitation.ts`) does not move papers here: its works are a track of their own.
 */
export async function rankPapers(
  papers: NormalizedPaper[],
  queries: string[],
  signal?: AbortSignal,
  progress?: ProgressReporter,
  onScored?: (entries: readonly RankedScoreEntry[]) => void,
  options: {
    /** Works on the co-citation path and their rank on it, recorded in the trace. */
    coCitationRank?: ReadonlyMap<NormalizedPaper, number>;
    preference?: LiteraturePreference;
  } = {},
): Promise<NormalizedPaper[]> {
  const coCitationRank = options.coCitationRank ?? new Map<NormalizedPaper, number>();
  const rerankQueries = dedupeQueries(queries);
  if (rerankQueries.length === 0) throw new InternalError("rankPapers needs at least one non-empty query");
  const currentYear = new Date().getFullYear();

  // Try reranker for relevance scoring
  let relevanceScores: number[] | null = null;
  try {
    const documents = papers.map((p) => {
      const parts = [p.title];
      if (p.abstract != null) parts.push(p.abstract);
      return parts.join(". ");
    });
    const rerankStart = Date.now();
    const provider = getRerankerProvider();
    const rerankConcurrency = getSettings().reranker.concurrency ?? DEFAULT_RERANKER_CONCURRENCY;
    const { perQuery } = await rerankQueriesBatched(provider, rerankQueries, documents, {
      concurrency: rerankConcurrency,
      signal,
    });
    relevanceScores = maxRelevancePerDocument(perQuery, documents.length);
    const rerankMs = Date.now() - rerankStart;
    const { min, median, max } = summarizeScores(relevanceScores);
    progress?.report({
      level: "stage",
      stage: "reranker",
      status: "done",
      message: `Reranker: ${papers.length} papers × ${rerankQueries.length} queries, ${rerankMs}ms, scores ${min.toFixed(3)}/${median.toFixed(3)}/${max.toFixed(3)}`,
      metrics: { inputCount: papers.length, durationMs: rerankMs, minScore: min, medianScore: median, maxScore: max },
    });
  } catch (err) {
    if (signal?.aborted === true) throw err;
    // Logged as well: DR, MCP and scripts pass no progress, and 11-10 evaluations ran 23 minutes on
    // impact alone (SiliconFlow balance out, 402) with nothing in the log.
    log.warn({ module: "Search" }, `Reranker failed; ranking on impact alone, no relevance floor: ${String(err)}`);
    progress?.report({
      level: "stage",
      stage: "reranker",
      status: "failed",
      code: "online_reranker_failed",
      message: `Reranker failed, quality-only fallback`,
      error: errorText(err),
    });
  }

  const scored = papers.map((p, i) => {
    const qScore = paperQualityScore(p, currentYear, options.preference);
    const relevance = relevanceScores?.[i] ?? null;
    if (relevance != null) {
      return { paper: p, score: combinedRankScore(relevance, qScore), relevance, qScore };
    }
    return { paper: p, score: qScore, relevance, qScore };
  });

  scored.sort((a, b) => b.score - a.score);
  const order = scored;

  // Log top candidates for debugging ranking decisions
  for (const [i, s] of order.slice(0, 15).entries()) {
    const path = coCitationRank.get(s.paper);
    log.debug(
      { module: "Search" },
      `rank #${i + 1}: score=${s.score.toFixed(3)} p=${s.relevance?.toFixed(3) ?? "n/a"} qual=${s.qScore.toFixed(3)}${path != null ? ` co-cited #${path}` : ""} | ${s.paper.title.slice(0, 70)}`,
    );
  }

  if (onScored != null) {
    const entries: RankedScoreEntry[] = order.map((s, i) => ({
      paper: s.paper,
      relevanceScore: s.relevance,
      qualityScore: s.qScore,
      finalScore: s.score,
      rankPosition: i + 1,
      coCitationRank: coCitationRank.get(s.paper) ?? null,
    }));
    onScored(entries);
  }

  return order.map((s) => s.paper);
}
