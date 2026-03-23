import { z } from "zod";
import { sqlite, db, getLanceDb } from "@/DB/Client";
import { retrievalViews, works, journalQualityCache } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { assertSafeLibraryId } from "@/Types/Library";
import { TIER_LABELS } from "@/Lib/Evidence";
import { rrfFuse } from "@/Lib/RRF";
import { withRetry } from "@/Lib/Retry";
import { embedTexts } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import type { CandidateEvidence, QueryPlan, QueryFilters } from "@/Types/Query";
import type { EmbeddingConfig, RetrievalConfig } from "@/Types/Settings";
import { objectTypeSchema, viewTypeSchema, sourceModeSchema } from "@/Types/Retrieval";
import { inArray } from "drizzle-orm";

/** Dual-path local retrieval: FTS5 + LanceDB ANN → RRF fusion */
export async function localRetrieval(
  plan: QueryPlan,
  filters?: QueryFilters,
  onDegradation?: (msg: string) => void,
  libraryId?: string,
  retrievalConfig?: RetrievalConfig,
  embeddingConfig?: EmbeddingConfig,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  const retrieval = retrievalConfig ?? getSettings().retrieval;
  const limit = retrieval.maxCandidates;
  const resolvedLibId = libraryId ?? getCurrentLibraryId();

  // Parallel FTS + ANN. ANN failure degrades to FTS-only (not fatal).
  const ftsQueries = [...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])];
  const annQueries = [plan.originalQuestion, ...plan.rewrites, ...(plan.nativeRewrites ?? [])];
  const [ftsResults, annResults] = await Promise.allSettled([
    Promise.resolve(ftsSearch(ftsQueries, limit, resolvedLibId)),
    annSearch(annQueries, limit, resolvedLibId, embeddingConfig, signal),
  ]);

  const ftsList = ftsResults.status === "fulfilled" ? ftsResults.value : [];
  const annList =
    annResults.status === "fulfilled"
      ? annResults.value
      : (() => {
          console.warn(`[Retrieval] ANN search failed, degrading to FTS-only: ${annResults.reason}`);
          onDegradation?.(`ANN search failed, using FTS-only results`);
          return [];
        })();

  const fused = rrfFuse([ftsList, annList], retrieval.rrfK, [retrieval.ftsWeight, retrieval.annWeight]);
  await fillContent(fused);
  const withContent = fused.filter((c) => c.content.length > 0);

  if (filters !== undefined) {
    return applyFiltersWithRelaxation(withContent, filters, onDegradation);
  }
  return withContent;
}

// --- Exported building blocks for overlapped pipeline ---

export { ftsSearch, annSearch, fillContent, applyFilters, applyFiltersWithRelaxation };

// --- FTS5 ---

const ftsRowSchema = z.object({
  id: z.string(),
  object_id: z.string(),
  work_id: z.string(),
  object_type: objectTypeSchema,
  view_type: viewTypeSchema,
  content: z.string(),
  page_num: z.number().nullable(),
  caption: z.string().nullable(),
  source_mode: sourceModeSchema,
});

type FtsRow = z.infer<typeof ftsRowSchema>;
const ftsRowArraySchema = z.array(ftsRowSchema);

function ftsSearch(phrases: string[], limit: number, libraryId: string): CandidateEvidence[] {
  const results: CandidateEvidence[] = [];

  for (const phrase of phrases) {
    // Skip empty/whitespace-only phrases
    const trimmed = phrase.trim();
    if (trimmed.length === 0) continue;

    // Escape FTS5 special characters, wrap in quotes for phrase match
    const ftsQuery = `"${trimmed.replace(/"/g, '""')}"`;

    let rows: FtsRow[];
    try {
      const stmt = sqlite.prepare(`
        SELECT rv.id, rv.object_id, rv.work_id, rv.object_type,
               rv.view_type, rv.content, rv.page_num,
               eo.caption, w.source_mode
        FROM retrieval_views_fts fts
        JOIN retrieval_views rv ON rv.rowid = fts.rowid
        JOIN evidence_objects eo ON eo.id = rv.object_id
        JOIN works w ON w.id = rv.work_id
        WHERE retrieval_views_fts MATCH ?
          AND w.library_id = ?
        ORDER BY rank
        LIMIT ?
      `);
      rows = ftsRowArraySchema.parse(stmt.all(ftsQuery, libraryId, limit));
    } catch (err) {
      console.warn(`[Retrieval] FTS query failed for "${trimmed}": ${(err as Error).message}`);
      continue;
    }

    for (const [i, row] of rows.entries()) {
      results.push({
        viewId: row.id,
        objectId: row.object_id,
        workId: row.work_id,
        objectType: row.object_type,
        viewType: row.view_type,
        content: row.content,
        pageNum: row.page_num,
        caption: row.caption,
        sourceMode: row.source_mode,
        strategy: "fts",
        rank: i + 1,
        rrfScore: 0,
        rerankScore: null,
      });
    }
  }

  return results;
}

// --- ANN (LanceDB) ---

/** Schema for LanceDB search results — validates only the fields we consume, allows extras (e.g. vector) */
const annResultRowSchema = z.object({
  id: z.string(),
  objectId: z.string(),
  workId: z.string(),
  objectType: objectTypeSchema,
  viewType: viewTypeSchema,
  pageNum: z.number(),
  caption: z.string(),
  sourceMode: sourceModeSchema,
  _distance: z.number(),
});
const annResultArraySchema = z.array(annResultRowSchema.passthrough());

async function annSearch(
  queryTexts: string[],
  limit: number,
  libraryId: string,
  embeddingConfig?: EmbeddingConfig,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  const lanceDb = await getLanceDb();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes("embeddings")) return [];

  const table = await lanceDb.openTable("embeddings");

  // Batch embed all query texts in one API call (saves N-1 round trips)
  const trimmed = queryTexts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (trimmed.length === 0) return [];

  const vectors = await withRetry(() => embedTexts(trimmed, embeddingConfig ?? getSettings().embedding, signal), {
    label: "batch embedding",
    signal,
  });
  const allResults: CandidateEvidence[] = [];

  for (const vector of vectors) {
    const results = annResultArraySchema.parse(
      await table
        .search(vector)
        .where(`libraryId = '${assertSafeLibraryId(libraryId)}'`)
        .limit(limit)
        .toArray(),
    );

    for (const [i, r] of results.entries()) {
      allResults.push({
        viewId: r.id,
        objectId: r.objectId,
        workId: r.workId,
        objectType: r.objectType,
        viewType: r.viewType,
        content: "", // Filled later from SQLite
        pageNum: r.pageNum,
        caption: r.caption,
        sourceMode: r.sourceMode,
        strategy: "ann",
        rank: i + 1,
        rrfScore: 0,
        rerankScore: null,
      });
    }
  }

  return allResults;
}

// --- Content fill (for ANN results that lack content) ---

async function fillContent(candidates: CandidateEvidence[]): Promise<void> {
  const needFill = candidates.filter((c) => c.content.length === 0);
  if (needFill.length === 0) return;

  const viewIds = [...new Set(needFill.map((c) => c.viewId))];
  const rows = db
    .select({ id: retrievalViews.id, content: retrievalViews.content })
    .from(retrievalViews)
    .where(inArray(retrievalViews.id, viewIds))
    .all();

  const contentMap = new Map(rows.map((r) => [r.id, r.content]));
  for (const c of needFill) {
    const content = contentMap.get(c.viewId);
    if (content !== undefined) {
      c.content = content;
    } else {
      console.warn(`[Retrieval] Missing content for viewId=${c.viewId}, candidate will be excluded`);
      // content stays "" → caller filters out empty-content candidates
    }
  }
}

// --- Metadata filters ---

function applyFilters(candidates: CandidateEvidence[], filters: QueryFilters): CandidateEvidence[] {
  const workIds = [...new Set(candidates.map((c) => c.workId))];
  const worksData = db.select().from(works).where(inArray(works.id, workIds)).all();
  const workMap = new Map(worksData.map((w) => [w.id, w]));

  // Load journal quality data if any journal-quality filter is active
  const needsJq =
    filters.minImpactFactor !== undefined || filters.maxSciQuartile !== undefined || filters.excludeWarned === true;

  const jqMap = new Map<string, { impactFactor: number | null; sciQuartile: string | null; isWarned: number | null }>();
  if (needsJq) {
    const journals = [...new Set(worksData.map((w) => w.journal).filter((j): j is string => j != null))];
    if (journals.length > 0) {
      const jqRows = db
        .select({
          journalName: journalQualityCache.journalName,
          impactFactor: journalQualityCache.impactFactor,
          sciQuartile: journalQualityCache.sciQuartile,
          isWarned: journalQualityCache.isWarned,
        })
        .from(journalQualityCache)
        .where(
          inArray(
            journalQualityCache.journalName,
            journals.map((j) => j.toLowerCase().trim()),
          ),
        )
        .all();
      for (const row of jqRows) {
        jqMap.set(row.journalName, row);
      }
    }
  }

  return candidates.filter((c) => {
    const work = workMap.get(c.workId);
    if (work === undefined) return false;
    if (filters.minYear !== undefined && (work.year === null || work.year < filters.minYear)) return false;
    if (filters.maxYear !== undefined && (work.year === null || work.year > filters.maxYear)) return false;
    if (
      filters.minCitationCount !== undefined &&
      (work.citationCount === null || work.citationCount < filters.minCitationCount)
    )
      return false;
    if (
      filters.minSourceQuality !== undefined &&
      (work.sourceQuality === null || work.sourceQuality > filters.minSourceQuality)
    )
      return false;
    if (filters.excludeRetracted === true && work.isRetracted === 1) return false;

    // Journal quality filters
    if (needsJq && work.journal != null) {
      const jq = jqMap.get(work.journal.toLowerCase().trim());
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
 */
function applyFiltersWithRelaxation(
  candidates: CandidateEvidence[],
  filters: QueryFilters,
  onDegradation?: (msg: string) => void,
): CandidateEvidence[] {
  const result = applyFilters(candidates, filters);
  if (result.length > 0) return result;

  if (filters.minSourceQuality === undefined) return result;

  // Try relaxing minSourceQuality one tier at a time
  for (let tier = filters.minSourceQuality + 1; tier <= 4; tier++) {
    const relaxed = applyFilters(candidates, { ...filters, minSourceQuality: tier });
    if (relaxed.length > 0) {
      const from = TIER_LABELS[filters.minSourceQuality] ?? String(filters.minSourceQuality);
      const to = TIER_LABELS[tier] ?? String(tier);
      onDegradation?.(`Quality filter relaxed: ${from} → ${to} (${relaxed.length} results)`);
      return relaxed;
    }
  }

  // Try with no quality filter at all
  const noQuality = applyFilters(candidates, { ...filters, minSourceQuality: undefined });
  if (noQuality.length > 0) {
    onDegradation?.(`Quality filter removed entirely (${noQuality.length} results)`);
    return noQuality;
  }

  onDegradation?.("No results even after filter relaxation");
  return [];
}
