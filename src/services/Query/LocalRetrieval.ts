import { sqlite, db, getLanceDb } from "@/DB/Client";
import { retrievalViews, works } from "@/DB/Schema";
import { rrfFuse } from "@/Lib/RRF";
import { withRetry } from "@/Lib/Retry";
import { embedTexts } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import type { CandidateEvidence, QueryPlan, QueryFilters } from "@/Types/Query";
import type { EmbeddingRecord } from "@/Types/Retrieval";
import { inArray } from "drizzle-orm";

/** Dual-path local retrieval: FTS5 + LanceDB ANN → RRF fusion */
export async function localRetrieval(
  plan: QueryPlan,
  filters?: QueryFilters,
  onDegradation?: (msg: string) => void,
): Promise<CandidateEvidence[]> {
  const { retrieval } = getSettings();
  const limit = retrieval.maxCandidates;

  // Parallel FTS + ANN. ANN failure degrades to FTS-only (not fatal).
  const [ftsResults, annResults] = await Promise.allSettled([
    Promise.resolve(ftsSearch(plan.keyphrases, limit)),
    annSearch([plan.originalQuestion, ...plan.rewrites], limit),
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

  const fused = rrfFuse([ftsList, annList], retrieval.rrfK);
  await fillContent(fused);

  if (filters !== undefined) {
    return applyFilters(fused, filters);
  }
  return fused;
}

// --- Exported building blocks for overlapped pipeline ---

export { ftsSearch, annSearch, fillContent, applyFilters, applyFiltersWithRelaxation };

// --- FTS5 ---

interface FtsRow {
  id: string;
  object_id: string;
  work_id: string;
  object_type: string;
  view_type: string;
  content: string;
  page_num: number | null;
  caption: string | null;
  source_mode: string;
}

function ftsSearch(phrases: string[], limit: number): CandidateEvidence[] {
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
        ORDER BY rank
        LIMIT ?
      `);
      rows = stmt.all(ftsQuery, limit) as FtsRow[];
    } catch (err) {
      console.warn(`[Retrieval] FTS query failed for "${trimmed}": ${(err as Error).message}`);
      continue;
    }

    for (const [i, row] of rows.entries()) {
      results.push({
        viewId: row.id,
        objectId: row.object_id,
        workId: row.work_id,
        objectType: row.object_type as CandidateEvidence["objectType"],
        viewType: row.view_type as CandidateEvidence["viewType"],
        content: row.content,
        pageNum: row.page_num,
        caption: row.caption,
        sourceMode: row.source_mode as CandidateEvidence["sourceMode"],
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

async function annSearch(queryTexts: string[], limit: number): Promise<CandidateEvidence[]> {
  const lanceDb = await getLanceDb();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes("embeddings")) return [];

  const table = await lanceDb.openTable("embeddings");

  // Batch embed all query texts in one API call (saves N-1 round trips)
  const trimmed = queryTexts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (trimmed.length === 0) return [];

  const vectors = await withRetry(() => embedTexts(trimmed, getSettings().embedding), { label: "batch embedding" });
  const allResults: CandidateEvidence[] = [];

  for (const vector of vectors) {
    const results = (await table.search(vector).limit(limit).toArray()) as Array<
      EmbeddingRecord & { _distance: number }
    >;

    for (const [i, r] of results.entries()) {
      allResults.push({
        viewId: r.id,
        objectId: r.objectId,
        workId: r.workId,
        objectType: r.objectType as CandidateEvidence["objectType"],
        viewType: r.viewType as CandidateEvidence["viewType"],
        content: "", // Filled later from SQLite
        pageNum: r.pageNum,
        caption: r.caption,
        sourceMode: r.sourceMode as CandidateEvidence["sourceMode"],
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
    if (content === undefined) {
      console.warn(`[Retrieval] Missing content for viewId=${c.viewId}`);
    }
    c.content = content ?? "";
  }
}

// --- Metadata filters ---

function applyFilters(candidates: CandidateEvidence[], filters: QueryFilters): CandidateEvidence[] {
  const workIds = [...new Set(candidates.map((c) => c.workId))];
  const worksData = db.select().from(works).where(inArray(works.id, workIds)).all();

  const workMap = new Map(worksData.map((w) => [w.id, w]));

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
    return true;
  });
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

  const TIER_LABELS: Record<number, string> = { 1: "top", 2: "high", 3: "medium", 4: "low" };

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
