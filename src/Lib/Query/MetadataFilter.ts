/**
 * Shared metadata & journal-quality filtering logic for both online ("strict") and local ("lenient")
 * retrieval paths. Keeps policy differences explicit in one place while sharing structural sets,
 * tier fallbacks, and relaxation stripping.
 */

import type { QueryFilters } from "@/Types/Query";
import type { JournalQuality } from "@/Types/Retrieval";

export interface MetadataFilterQuality {
  tier: number | null;
  impactFactor: number | null;
  sciQuartile: string | null;
  isWarned: boolean;
  /** "default" indicates external lookup missed or failed (no real quality data). */
  source: JournalQuality["source"];
}

export interface MetadataFilterTarget {
  year: number | null;
  citationCount: number | null;
  sourceQuality: number | null;
  isRetracted: boolean;
  paperType: string | null | undefined;
  language: string | null | undefined;
  /** Absent (null/undefined) means journal not in quality table / not enriched. */
  quality: MetadataFilterQuality | null | undefined;
}

/**
 * - "strict" (online acquisition): exclude when quality data is missing on precise IF/quartile filters;
 *   unknown coarse sourceQuality (un-enriched) passes.
 * - "lenient" (local retrieval): allow through when journal quality is missing or source === "default";
 *   degrade to tierFallback when precise IF/quartile is null on a known source (e.g. OpenAlex).
 */
export type MetadataFilterPolicy = "strict" | "lenient";

export interface CompiledMetadataFilterSets {
  includeTypes: Set<string> | null;
  excludeTypes: Set<string> | null;
  languages: Set<string> | null;
}

const QUARTILE_ORDER: Record<string, number> = { Q1: 1, Q2: 2, Q3: 3, Q4: 4 };

/** Numeric rank for SCI quartile (Q1=1 .. Q4=4; unknown=5). */
export function quartileRank(q: string): number {
  return QUARTILE_ORDER[q] ?? 5;
}

/** Coarse tier equivalent when precise Impact Factor is unavailable (e.g. OpenAlex or CS venues). */
export function impactFactorTierFallback(minImpactFactor: number): number {
  return minImpactFactor >= 10 ? 1 : minImpactFactor >= 5 ? 2 : 3;
}

/** Coarse tier equivalent when precise SCI quartile is unavailable. */
export function sciQuartileTierFallback(maxSciQuartile: string): number {
  const maxRank = quartileRank(maxSciQuartile);
  return maxRank === 1 ? 2 : maxRank === 2 ? 3 : 4;
}

/** Pre-compile array filter fields into Sets once per filter pass. */
export function compileMetadataFilterSets(filters: QueryFilters): CompiledMetadataFilterSets {
  return {
    includeTypes:
      filters.includePaperTypes != null && filters.includePaperTypes.length > 0
        ? new Set<string>(filters.includePaperTypes)
        : null,
    excludeTypes:
      filters.excludePaperTypes != null && filters.excludePaperTypes.length > 0
        ? new Set<string>(filters.excludePaperTypes)
        : null,
    languages: filters.languages != null && filters.languages.length > 0 ? new Set<string>(filters.languages) : null,
  };
}

/** True when at least one filter field carries an active constraint. */
export function hasActiveFilters(filters: QueryFilters): boolean {
  return (
    filters.minYear !== undefined ||
    filters.maxYear !== undefined ||
    filters.minCitationCount !== undefined ||
    filters.minSourceQuality !== undefined ||
    filters.minImpactFactor !== undefined ||
    filters.maxSciQuartile !== undefined ||
    filters.excludeWarned === true ||
    filters.excludeRetracted === true ||
    (filters.includePaperTypes != null && filters.includePaperTypes.length > 0) ||
    (filters.excludePaperTypes != null && filters.excludePaperTypes.length > 0) ||
    (filters.languages != null && filters.languages.length > 0)
  );
}

/** True when any journal/source quality constraint is active. */
export function hasQualityFilters(filters: QueryFilters): boolean {
  return (
    filters.minSourceQuality !== undefined ||
    filters.minImpactFactor !== undefined ||
    filters.maxSciQuartile !== undefined ||
    filters.excludeWarned === true
  );
}

/** True when any relaxable (quality or citation) constraint is active. */
export function hasRelaxableFilters(filters: QueryFilters): boolean {
  return hasQualityFilters(filters) || filters.minCitationCount !== undefined;
}

/** Keep structural + citation filters, stripping journal/source quality constraints. */
export function stripQualityFilters(filters: QueryFilters): QueryFilters {
  return {
    minYear: filters.minYear,
    maxYear: filters.maxYear,
    minCitationCount: filters.minCitationCount,
    excludeRetracted: filters.excludeRetracted,
    includePaperTypes: filters.includePaperTypes,
    excludePaperTypes: filters.excludePaperTypes,
    languages: filters.languages,
  };
}

/** Keep only structural filters (year, retraction, paper type, language), stripping quality + citation. */
export function stripQualityAndCitationFilters(filters: QueryFilters): QueryFilters {
  return {
    minYear: filters.minYear,
    maxYear: filters.maxYear,
    excludeRetracted: filters.excludeRetracted,
    includePaperTypes: filters.includePaperTypes,
    excludePaperTypes: filters.excludePaperTypes,
    languages: filters.languages,
  };
}

/** Evaluate whether a paper/work satisfies `filters` under the chosen policy ("strict" or "lenient"). */
export function matchesMetadataFilter(
  item: MetadataFilterTarget,
  filters: QueryFilters,
  policy: MetadataFilterPolicy,
  compiled: CompiledMetadataFilterSets = compileMetadataFilterSets(filters),
): boolean {
  if (filters.minYear !== undefined && (item.year === null || item.year < filters.minYear)) return false;
  if (filters.maxYear !== undefined && (item.year === null || item.year > filters.maxYear)) return false;

  // null = unknown (enrichment failed / provider didn't return), not "zero citations".
  // Let through — downstream ranking naturally deprioritizes papers without citation data.
  if (
    filters.minCitationCount !== undefined &&
    item.citationCount !== null &&
    item.citationCount < filters.minCitationCount
  ) {
    return false;
  }

  if (filters.excludeRetracted === true && item.isRetracted) return false;

  if (filters.minSourceQuality !== undefined) {
    if (policy === "strict") {
      if (item.sourceQuality !== null && item.sourceQuality > filters.minSourceQuality) return false;
    } else {
      if (item.sourceQuality === null || item.sourceQuality > filters.minSourceQuality) return false;
    }
  }

  if (filters.minImpactFactor !== undefined) {
    const jq = item.quality;
    if (policy === "strict") {
      if (jq == null) return false;
      if (jq.impactFactor !== null) {
        if (jq.impactFactor < filters.minImpactFactor) return false;
      } else {
        const tierFallback = impactFactorTierFallback(filters.minImpactFactor);
        if (jq.tier === null || jq.tier > tierFallback) return false;
      }
    } else if (jq != null && jq.source !== "default") {
      if (jq.impactFactor !== null) {
        if (jq.impactFactor < filters.minImpactFactor) return false;
      } else {
        const tierFallback = impactFactorTierFallback(filters.minImpactFactor);
        const effectiveTier = jq.tier ?? item.sourceQuality;
        if (effectiveTier !== null && effectiveTier > tierFallback) return false;
      }
    }
  }

  if (filters.maxSciQuartile !== undefined) {
    const jq = item.quality;
    const maxRank = quartileRank(filters.maxSciQuartile);
    if (policy === "strict") {
      if (jq == null) return false;
      if (jq.sciQuartile !== null) {
        if (quartileRank(jq.sciQuartile) > maxRank) return false;
      } else {
        const tierFallback = sciQuartileTierFallback(filters.maxSciQuartile);
        if (jq.tier === null || jq.tier > tierFallback) return false;
      }
    } else if (jq != null && jq.source !== "default") {
      if (jq.sciQuartile !== null) {
        if (quartileRank(jq.sciQuartile) > maxRank) return false;
      } else {
        const tierFallback = sciQuartileTierFallback(filters.maxSciQuartile);
        const effectiveTier = jq.tier ?? item.sourceQuality;
        if (effectiveTier !== null && effectiveTier > tierFallback) return false;
      }
    }
  }

  if (filters.excludeWarned === true && item.quality?.isWarned === true) return false;

  if (compiled.includeTypes != null) {
    if (item.paperType == null || !compiled.includeTypes.has(item.paperType)) return false;
  }
  if (compiled.excludeTypes != null) {
    if (item.paperType != null && compiled.excludeTypes.has(item.paperType)) return false;
  }
  if (compiled.languages != null) {
    if (item.language == null || !compiled.languages.has(item.language)) return false;
  }

  return true;
}
