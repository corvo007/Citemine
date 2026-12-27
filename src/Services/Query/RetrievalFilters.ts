/**
 * Metadata filters on retrieved candidates (year, citations, source quality, journal, language, type),
 * with progressive relaxation when strict criteria yield 0 results.
 */

import { db } from "@/DB/Client";
import { works, journalQualityCache } from "@/DB/Schema";
import { inArray } from "drizzle-orm";
import { TIER_LABELS } from "@/Lib/Evidence/EvidenceScore";
import type { CandidateEvidence, QueryFilters } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import type { LibraryScope } from "@/Types/Library";
import { journalQualitySourceSchema } from "@/Types/Retrieval";
import { journalQualityKey } from "@/Lib/Paper/MetadataText";
import {
  compileMetadataFilterSets,
  hasQualityFilters,
  hasRelaxableFilters,
  matchesMetadataFilter,
  stripQualityAndCitationFilters,
  stripQualityFilters,
  type MetadataFilterQuality,
} from "@/Lib/Query/MetadataFilter";
import { scopedWorkIds } from "@/Services/Query/RetrievalScope";

const IN_BATCH_SIZE = 400;

// --- Metadata filters ---

interface WorkFilterRow {
  year: number | null;
  citationCount: number | null;
  sourceQuality: number | null;
  isRetracted: number | null;
  journal: string | null;
  language: string | null;
  paperType: string | null;
}

/** Prefetched metadata for filter operations — fetch once, filter many times. */
interface FilterMetadata {
  workMap: Map<string, WorkFilterRow>;
  jqMap: Map<string, MetadataFilterQuality>;
  workJournalNorm: Map<string, string>;
}

/** Fetch work + journal quality metadata for a set of work IDs (DB reads happen here only). */
function prefetchFilterMetadataForWorkIds(workIds: readonly string[]): FilterMetadata {
  const uniqueWorkIds = [...new Set(workIds)];
  const workMap = new Map<string, WorkFilterRow>();
  for (let i = 0; i < uniqueWorkIds.length; i += IN_BATCH_SIZE) {
    const batch = uniqueWorkIds.slice(i, i + IN_BATCH_SIZE);
    const rows = db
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
      .where(inArray(works.id, batch))
      .all();
    for (const row of rows) workMap.set(row.id, row);
  }

  const workJournalNorm = new Map<string, string>();
  const normalizedJournalSet = new Set<string>();
  for (const [id, work] of workMap) {
    if (work.journal != null) {
      const norm = journalQualityKey(work.journal);
      if (norm.length > 0) {
        workJournalNorm.set(id, norm);
        normalizedJournalSet.add(norm);
      }
    }
  }

  const jqMap = new Map<string, MetadataFilterQuality>();
  const normalizedJournals = [...normalizedJournalSet];
  for (let i = 0; i < normalizedJournals.length; i += IN_BATCH_SIZE) {
    const batch = normalizedJournals.slice(i, i + IN_BATCH_SIZE);
    const jqRows = db
      .select({
        journalName: journalQualityCache.journalName,
        qualityTier: journalQualityCache.qualityTier,
        impactFactor: journalQualityCache.impactFactor,
        sciQuartile: journalQualityCache.sciQuartile,
        isWarned: journalQualityCache.isWarned,
        source: journalQualityCache.source,
      })
      .from(journalQualityCache)
      .where(inArray(journalQualityCache.journalName, batch))
      .all();
    for (const row of jqRows) {
      const parsedSource = journalQualitySourceSchema.safeParse(row.source);
      jqMap.set(row.journalName, {
        tier: row.qualityTier,
        impactFactor: row.impactFactor,
        sciQuartile: row.sciQuartile,
        isWarned: row.isWarned === 1,
        source: parsedSource.success ? parsedSource.data : "default",
      });
    }
  }

  return { workMap, jqMap, workJournalNorm };
}

function workMatchesFilters(
  workId: string,
  filters: QueryFilters,
  meta: FilterMetadata,
  compiled: ReturnType<typeof compileMetadataFilterSets>,
): boolean {
  const work = meta.workMap.get(workId);
  if (work === undefined) return false;
  const normJournal = meta.workJournalNorm.get(workId);
  const jq = normJournal !== undefined ? meta.jqMap.get(normJournal) : undefined;
  return matchesMetadataFilter(
    {
      year: work.year,
      citationCount: work.citationCount,
      sourceQuality: work.sourceQuality,
      isRetracted: work.isRetracted === 1,
      paperType: work.paperType,
      language: work.language,
      quality: jq ?? null,
    },
    filters,
    "lenient",
    compiled,
  );
}

interface RelaxationResult<T> {
  items: T[];
  effectiveFilters: QueryFilters;
  relaxed: boolean;
}

/**
 * Shared progressive relaxation for local filtering (both pre-filter work IDs and post-hoc candidates):
 * 1. Exact filters.
 * 2. If minSourceQuality is set, relax it one tier at a time (tier+1 .. 4).
 * 3. Strip all journal/source quality filters (minSourceQuality, minImpactFactor, maxSciQuartile, excludeWarned).
 * 4. Strip minCitationCount as well (keeping structural filters: year, retraction, paperType, language).
 */
function filterWithRelaxation<T>(
  items: readonly T[],
  workIdOf: (item: T) => string,
  filters: QueryFilters,
  meta: FilterMetadata,
  onDegradation?: (notice: ProgressLine) => void,
): RelaxationResult<T> {
  const run = (f: QueryFilters): T[] => {
    const compiled = compileMetadataFilterSets(f);
    return items.filter((item) => workMatchesFilters(workIdOf(item), f, meta, compiled));
  };

  const strict = run(filters);
  if (strict.length > 0) return { items: strict, effectiveFilters: filters, relaxed: false };

  if (!hasRelaxableFilters(filters)) return { items: [], effectiveFilters: filters, relaxed: false };

  // Step 1: Relax minSourceQuality one tier at a time
  if (filters.minSourceQuality !== undefined) {
    for (let tier = filters.minSourceQuality + 1; tier <= 4; tier++) {
      const nextFilters: QueryFilters = { ...filters, minSourceQuality: tier };
      const relaxed = run(nextFilters);
      if (relaxed.length > 0) {
        const from = TIER_LABELS[filters.minSourceQuality] ?? String(filters.minSourceQuality);
        const to = TIER_LABELS[tier] ?? String(tier);
        onDegradation?.({
          code: "quality_filter_relaxed",
          message: `Quality filter relaxed: ${from} → ${to} (${relaxed.length} results)`,
          metrics: { fromTier: filters.minSourceQuality, toTier: tier, count: relaxed.length },
        });
        return { items: relaxed, effectiveFilters: nextFilters, relaxed: true };
      }
    }
  }

  // Step 2: Strip all journal/source quality filters (keeps citation + structural filters)
  if (hasQualityFilters(filters)) {
    const noQualityFilters = stripQualityFilters(filters);
    const noQuality = run(noQualityFilters);
    if (noQuality.length > 0) {
      onDegradation?.({
        code: "quality_filter_removed",
        message: `Quality filter removed entirely (${noQuality.length} results)`,
        metrics: { count: noQuality.length },
      });
      return { items: noQuality, effectiveFilters: noQualityFilters, relaxed: true };
    }
  }

  // Step 3: Also strip minCitationCount (keeps structural filters only)
  if (filters.minCitationCount !== undefined) {
    const structuralFilters = stripQualityAndCitationFilters(filters);
    const noCitation = run(structuralFilters);
    if (noCitation.length > 0) {
      onDegradation?.({
        code: "quality_filter_removed",
        message: `Quality and citation filters removed (${noCitation.length} results)`,
        metrics: { count: noCitation.length, relaxedCitation: true },
      });
      return { items: noCitation, effectiveFilters: structuralFilters, relaxed: true };
    }
  }

  onDegradation?.({ code: "no_results_after_relaxation", message: "No results even after filter relaxation" });
  return { items: [], effectiveFilters: filters, relaxed: true };
}

/**
 * Pre-filter work IDs in `scope` (narrowed to `paperIds` when given) against `filters` before
 * FTS/ANN recall, reusing the same progressive relaxation ladder when strict filters match 0 works.
 */
export function resolveEligibleWorkIds(
  scope: LibraryScope,
  filters: QueryFilters,
  paperIds?: string[],
  onDegradation?: (notice: ProgressLine) => void,
): { workIds: string[]; effectiveFilters: QueryFilters; relaxed: boolean } {
  const candidateWorkIds = scopedWorkIds(scope, paperIds);
  if (candidateWorkIds.length === 0) return { workIds: [], effectiveFilters: filters, relaxed: false };
  const meta = prefetchFilterMetadataForWorkIds(candidateWorkIds);
  const result = filterWithRelaxation(candidateWorkIds, (id) => id, filters, meta, onDegradation);
  return { workIds: result.items, effectiveFilters: result.effectiveFilters, relaxed: result.relaxed };
}

/**
 * Apply filters with progressive relaxation if results are empty.
 * Fetches metadata ONCE and reuses it across all relaxation attempts.
 */
export function applyFiltersWithRelaxation(
  candidates: CandidateEvidence[],
  filters: QueryFilters,
  onDegradation?: (notice: ProgressLine) => void,
): CandidateEvidence[] {
  if (candidates.length === 0) return [];
  const meta = prefetchFilterMetadataForWorkIds(candidates.map((c) => c.workId));
  return filterWithRelaxation(candidates, (c) => c.workId, filters, meta, onDegradation).items;
}
