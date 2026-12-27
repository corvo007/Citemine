import type { RankedScoreEntry } from "@/Services/Online/CandidateRanking";
import { type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { type PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";

// ── Provenance gate events ────────────────────────────────────

/** byProvider counter — multi-count semantics: papers with sources=["a","b"] count for both. */
function countByProvider(
  papers: readonly NormalizedPaper[],
  pickSources: (p: NormalizedPaper) => string[] | undefined,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const p of papers) {
    for (const s of pickSources(p) ?? []) {
      counts[s] = (counts[s] ?? 0) + 1;
    }
  }
  return counts;
}

export function emitDedupEvent(
  tracer: Tracer | undefined,
  _funnel: PaperFunnel,
  raw: readonly NormalizedPaper[],
  deduped: readonly NormalizedPaper[],
): void {
  // Funnel entries were pre-seeded in onBatch callbacks (before dedup). dedup
  // calls mergeProvenance on kept winners in-place, so funnel entries already have
  // merged sources — no need to re-seed here.
  const uniqueByProvider: Record<string, number> = {};
  for (const p of deduped) {
    const only = p.sources?.[0];
    if (p.sources?.length === 1 && only != null) {
      uniqueByProvider[only] = (uniqueByProvider[only] ?? 0) + 1;
    }
  }
  const overlap = deduped.filter((p) => (p.sources?.length ?? 0) >= 2).length;
  tracer?.event("provenance:dedup", {
    pid: PID.SEARCH,
    attrs: {
      rawCount: raw.length,
      uniqueCount: deduped.length,
      byProviderMultiCount: countByProvider(deduped, (p) => p.sources),
      uniqueByProvider,
      duplicateOverlapCount: overlap,
    },
  });
}

export function emitFilterEvent(
  tracer: Tracer | undefined,
  before: readonly NormalizedPaper[],
  after: readonly NormalizedPaper[],
): void {
  if (tracer == null) return;
  const afterKeys = new Set(after.map((p) => p.doi ?? p.title));
  let filteredByYear = 0;
  let filteredByQuality = 0;
  let filteredByOther = 0;
  for (const p of before) {
    if (afterKeys.has(p.doi ?? p.title)) continue;
    if (p.quality !== undefined) filteredByQuality++;
    else if (p.year != null) filteredByYear++;
    else filteredByOther++;
  }
  tracer.event("provenance:filter", {
    pid: PID.SEARCH,
    attrs: {
      before: before.length,
      after: after.length,
      filteredOutCount: before.length - after.length,
      filteredOutByYear: filteredByYear,
      filteredOutByQuality: filteredByQuality,
      filteredOutByOther: filteredByOther,
      byProviderMultiCount: countByProvider(after, (p) => p.sources),
    },
  });
}

export function emitRankEvent(
  tracer: Tracer | undefined,
  entries: readonly RankedScoreEntry[],
  topCandidates: number,
): void {
  if (tracer == null) return;
  const inTopN = entries.filter((e) => e.rankPosition <= topCandidates);
  // Per-provider average relevance + quality (multi-count). null relevance treated as 0.
  const acc: Record<string, { rSum: number; qSum: number; count: number }> = {};
  for (const e of inTopN) {
    for (const s of e.paper.sources ?? []) {
      const a = acc[s] ?? { rSum: 0, qSum: 0, count: 0 };
      a.rSum += e.relevanceScore ?? 0;
      a.qSum += e.qualityScore;
      a.count++;
      acc[s] = a;
    }
  }
  const averageRelevanceByProvider: Record<string, number> = {};
  const averageQualityByProvider: Record<string, number> = {};
  for (const [s, a] of Object.entries(acc)) {
    averageRelevanceByProvider[s] = a.count > 0 ? +(a.rSum / a.count).toFixed(4) : 0;
    averageQualityByProvider[s] = a.count > 0 ? +(a.qSum / a.count).toFixed(4) : 0;
  }
  tracer.event("provenance:rank", {
    pid: PID.SEARCH,
    attrs: {
      inputCount: entries.length,
      topNCount: inTopN.length,
      topCandidates,
      coCitedInTopN: inTopN.filter((e) => e.coCitationRank != null).length,
      byProviderInTopN: countByProvider(
        inTopN.map((e) => e.paper),
        (p) => p.sources,
      ),
      averageRelevanceByProvider,
      averageQualityByProvider,
    },
  });
}

// ── Provenance span attribute helpers ─────────────────────────

/** Build provider-batch summary for `search:<provider>` span attrs. */
export function summarizeProviderBatch(papers: NormalizedPaper[], requested: number): Record<string, unknown> {
  const dois: string[] = [];
  let withAbstract = 0;
  let withDoi = 0;
  let withFulltextUrl = 0;
  const yearBuckets = {
    ">2024": 0,
    "2020-2024": 0,
    "2015-2019": 0,
    "2010-2014": 0,
    "<2010": 0,
    unknown: 0,
  };
  for (const p of papers) {
    if (p.doi != null) {
      dois.push(p.doi);
      withDoi++;
    }
    if (p.abstract != null && p.abstract.length > 0) withAbstract++;
    if (p.pdfUrl != null || p.landingPageUrl != null) withFulltextUrl++;
    const y = p.year;
    if (y == null) yearBuckets["unknown"]++;
    else if (y > 2024) yearBuckets[">2024"]++;
    else if (y >= 2020) yearBuckets["2020-2024"]++;
    else if (y >= 2015) yearBuckets["2015-2019"]++;
    else if (y >= 2010) yearBuckets["2010-2014"]++;
    else yearBuckets["<2010"]++;
  }
  return {
    dois,
    requested,
    returned: papers.length,
    withAbstract,
    withDoi,
    withFulltextUrl,
    yearHistogram: yearBuckets,
  };
}
