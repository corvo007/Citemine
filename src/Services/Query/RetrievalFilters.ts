/** Metadata filters on retrieved candidates (year, citations, source quality, journal, language, type), with source quality relaxed a tier at a time when nothing passes. */

import { db } from "@/DB/Client";
import { works, journalQualityCache } from "@/DB/Schema";
import { inArray } from "drizzle-orm";
import { TIER_LABELS } from "@/Lib/Evidence/EvidenceScore";
import type { CandidateEvidence, QueryFilters } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import { journalQualityKey } from "@/Lib/Paper/MetadataText";

// --- Metadata filters ---

/** Prefetched metadata for filter operations — fetch once, filter many times. */
interface FilterMetadata {
  workMap: Map<
    string,
    {
      year: number | null;
      citationCount: number | null;
      sourceQuality: number | null;
      isRetracted: number | null;
      journal: string | null;
      language: string | null;
      paperType: string | null;
    }
  >;
  jqMap: Map<string, { impactFactor: number | null; sciQuartile: string | null; isWarned: number | null }>;
  workJournalNorm: Map<string, string>;
}

/** Fetch work + journal quality metadata for a set of candidates (DB reads happen here only). */
function prefetchFilterMetadata(candidates: CandidateEvidence[]): FilterMetadata {
  const workIds = [...new Set(candidates.map((c) => c.workId))];
  const worksData = db
    .select({
      id: works.id,
      year: works.year,
      citationCount: works.citationCount,
      sourceQuality: works.sourceQuality,
      isRetracted: works.isRetracted,
      journal: works.journal,
      language: works.language,
      paperType: works.paperType,
    })
    .from(works)
    .where(inArray(works.id, workIds))
    .all();
  const workMap = new Map(worksData.map((w) => [w.id, w]));

  const jqMap = new Map<string, { impactFactor: number | null; sciQuartile: string | null; isWarned: number | null }>();
  const normalizedJournals = [
    ...new Set(
      worksData
        .map((w) => (w.journal != null ? journalQualityKey(w.journal) : null))
        .filter((j): j is string => j != null && j.length > 0),
    ),
  ];
  if (normalizedJournals.length > 0) {
    const jqRows = db
      .select({
        journalName: journalQualityCache.journalName,
        impactFactor: journalQualityCache.impactFactor,
        sciQuartile: journalQualityCache.sciQuartile,
        isWarned: journalQualityCache.isWarned,
      })
      .from(journalQualityCache)
      .where(inArray(journalQualityCache.journalName, normalizedJournals))
      .all();
    for (const row of jqRows) {
      jqMap.set(row.journalName, row);
    }
  }

  // Pre-build workId→normalized journal lookup so filter loop avoids repeated toLowerCase/trim
  const workJournalNorm = new Map<string, string>();
  for (const w of worksData) {
    if (w.journal != null) workJournalNorm.set(w.id, journalQualityKey(w.journal));
  }

  return { workMap, jqMap, workJournalNorm };
}

/** Apply filters using prefetched metadata (no DB access). */
function applyFiltersWithMeta(
  candidates: CandidateEvidence[],
  filters: QueryFilters,
  meta: FilterMetadata,
): CandidateEvidence[] {
  const needsJq =
    filters.minImpactFactor !== undefined || filters.maxSciQuartile !== undefined || filters.excludeWarned === true;

  const includeTypes =
    filters.includePaperTypes != null && filters.includePaperTypes.length > 0
      ? new Set<string>(filters.includePaperTypes)
      : null;
  const excludeTypes =
    filters.excludePaperTypes != null && filters.excludePaperTypes.length > 0
      ? new Set<string>(filters.excludePaperTypes)
      : null;
  const languageSet =
    filters.languages != null && filters.languages.length > 0 ? new Set<string>(filters.languages) : null;

  return candidates.filter((c) => {
    const work = meta.workMap.get(c.workId);
    if (work === undefined) return false;
    if (filters.minYear !== undefined && (work.year === null || work.year < filters.minYear)) return false;
    if (filters.maxYear !== undefined && (work.year === null || work.year > filters.maxYear)) return false;
    // null = unknown (enrichment failed / provider didn't return), not "zero citations".
    // Let through — downstream ranking naturally deprioritizes papers without citation data.
    if (
      filters.minCitationCount !== undefined &&
      work.citationCount !== null &&
      work.citationCount < filters.minCitationCount
    )
      return false;
    if (
      filters.minSourceQuality !== undefined &&
      (work.sourceQuality === null || work.sourceQuality > filters.minSourceQuality)
    )
      return false;
    if (filters.excludeRetracted === true && work.isRetracted === 1) return false;

    if (includeTypes != null) {
      if (work.paperType == null || !includeTypes.has(work.paperType)) return false;
    }
    if (excludeTypes != null) {
      if (work.paperType != null && excludeTypes.has(work.paperType)) return false;
    }
    if (languageSet != null) {
      if (work.language == null || !languageSet.has(work.language)) return false;
    }

    // Journal quality filters (use pre-normalized journal name from prefetch).
    // A paper whose journal is missing from the quality table passes these filters: the filters
    // express "exclude journals known to be below the bar", not "require a known journal", the
    // same lenient policy citationCount uses for unknown counts.
    if (needsJq && work.journal != null) {
      const jq = meta.jqMap.get(meta.workJournalNorm.get(c.workId) ?? "");
      if (jq != null) {
        if (
          filters.minImpactFactor !== undefined &&
          (jq.impactFactor === null || jq.impactFactor < filters.minImpactFactor)
        )
          return false;
        if (filters.maxSciQuartile !== undefined && jq.sciQuartile != null) {
          if (quartileRank(jq.sciQuartile) > quartileRank(filters.maxSciQuartile)) return false;
        }
        if (filters.excludeWarned === true && jq.isWarned === 1) return false;
      }
    }

    return true;
  });
}

const QUARTILE_ORDER: Record<string, number> = { Q1: 1, Q2: 2, Q3: 3, Q4: 4 };

function quartileRank(q: string): number {
  return QUARTILE_ORDER[q] ?? 5; // unknown quartile ranks worst
}

/**
 * Apply filters with progressive relaxation if results are empty.
 * Relaxes minSourceQuality by one tier at a time (1→2→3→4→removed).
 * Fetches metadata ONCE, reuses for all relaxation attempts.
 */
export function applyFiltersWithRelaxation(
  candidates: CandidateEvidence[],
  filters: QueryFilters,
  onDegradation?: (notice: ProgressLine) => void,
): CandidateEvidence[] {
  // Fetch metadata once — reuse across all relaxation attempts (was: up to 5× redundant DB queries)
  const meta = prefetchFilterMetadata(candidates);

  const result = applyFiltersWithMeta(candidates, filters, meta);
  if (result.length > 0) return result;

  if (filters.minSourceQuality === undefined) return result;

  // Try relaxing minSourceQuality one tier at a time
  for (let tier = filters.minSourceQuality + 1; tier <= 4; tier++) {
    const relaxed = applyFiltersWithMeta(candidates, { ...filters, minSourceQuality: tier }, meta);
    if (relaxed.length > 0) {
      const from = TIER_LABELS[filters.minSourceQuality] ?? String(filters.minSourceQuality);
      const to = TIER_LABELS[tier] ?? String(tier);
      onDegradation?.({
        code: "quality_filter_relaxed",
        message: `Quality filter relaxed: ${from} → ${to} (${relaxed.length} results)`,
        metrics: { fromTier: filters.minSourceQuality, toTier: tier, count: relaxed.length },
      });
      return relaxed;
    }
  }

  // Try with no quality filter at all
  const noQuality = applyFiltersWithMeta(candidates, { ...filters, minSourceQuality: undefined }, meta);
  if (noQuality.length > 0) {
    onDegradation?.({
      code: "quality_filter_removed",
      message: `Quality filter removed entirely (${noQuality.length} results)`,
      metrics: { count: noQuality.length },
    });
    return noQuality;
  }

  onDegradation?.({ code: "no_results_after_relaxation", message: "No results even after filter relaxation" });
  return [];
}
