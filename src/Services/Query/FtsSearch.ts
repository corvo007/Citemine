/** Full-text (FTS5) retrieval: phrase and concept cascades, entity-only search, rows to candidates. */

import { z } from "zod";
import { sqlite } from "@/DB/Client";
import { ftsConceptClause, relaxationLadder, type ConceptGroups } from "@/Lib/Query/LexicalConcepts";
import { extractFtsOrTerms } from "@/Lib/Query/FtsTerms";
import { log } from "@/Lib/Logger";
import type { CandidateEvidence } from "@/Types/Query";
import { objectTypeSchema, viewTypeSchema, sourceModeSchema } from "@/Types/Retrieval";
import type { LibraryScope } from "@/Types/Library";
import { ftsScopeFilter } from "@/Services/Query/RetrievalScope";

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
  discourse_mask: z.number(),
});

type FtsRow = z.infer<typeof ftsRowSchema>;
const ftsRowArraySchema = z.array(ftsRowSchema);

const WORK_ID_JSON_EACH_THRESHOLD = 500;

function buildWorkIdFilter(workIds?: string[]): { clause: string; params: string[] } {
  if (workIds == null || workIds.length === 0) return { clause: "", params: [] };
  if (workIds.length > WORK_ID_JSON_EACH_THRESHOLD) {
    return {
      clause: "AND rv.work_id IN (SELECT value FROM json_each(?))",
      params: [JSON.stringify(workIds)],
    };
  }
  return {
    clause: `AND rv.work_id IN (${workIds.map(() => "?").join(",")})`,
    params: workIds,
  };
}

export function ftsSearch(
  phrases: string[],
  limit: number,
  scope: LibraryScope,
  concepts?: ConceptGroups,
  workIds?: string[],
): CandidateEvidence[] {
  return ftsSearchMulti(phrases, limit, scope, concepts, workIds);
}

/**
 * Cascade strict → relaxed MATCH expressions: stricter matches keep the top ranks and each
 * relaxed level only fills the remaining slots, so one rare strict hit cannot starve a route.
 */
function cascadeFts(
  stmt: ReturnType<typeof sqlite.prepare>,
  levels: string[],
  scopeParams: (string | number)[],
  limit: number,
  label: string,
): FtsRow[] {
  const rows: FtsRow[] = [];
  const seen = new Set<string>();
  for (const [i, query] of levels.entries()) {
    if (rows.length >= limit) break;
    let levelRows: FtsRow[];
    try {
      levelRows = ftsRowArraySchema.parse(stmt.all([query, ...scopeParams, limit]));
    } catch (err) {
      log.warn({ module: "Retrieval" }, `FTS query failed for "${label}": ${(err as Error).message}`);
      continue;
    }
    const before = rows.length;
    for (const row of levelRows) {
      if (rows.length >= limit) break;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
    if (i > 0 && rows.length > before)
      log.debug({ module: "Retrieval" }, `FTS relaxed ${i} step(s) for "${label}": +${rows.length - before}`);
  }
  return rows;
}

function ftsRowsToCandidates(rows: FtsRow[]): CandidateEvidence[] {
  return rows.map((row, i) => ({
    viewId: row.id,
    objectId: row.object_id,
    workId: row.work_id,
    objectType: row.object_type,
    viewType: row.view_type,
    content: row.content,
    pageNum: row.page_num,
    caption: row.caption,
    sourceMode: row.source_mode,
    strategy: "fts" as const,
    rank: i + 1,
    rrfScore: 0,
    rerankScore: null,
    discourseMask: row.discourse_mask,
  }));
}

/**
 * Concept groups are required (OR within, AND between); the phrase's words only rank within
 * that set. Relaxed levels drop the least essential group first; any phrase word is the last resort.
 */
function ftsPhraseLevels(words: string[], concepts?: ConceptGroups): string[] {
  const anyWord = words.join(" OR ");
  if (concepts == null || concepts.length === 0) return [anyWord];
  return relaxationLadder(concepts).map((groups) => `${ftsConceptClause(groups)} AND (${anyWord})`);
}

/** FTS search across libraries. workIds narrows to specific papers (pre-filter). */
export function ftsSearchMulti(
  phrases: string[],
  limit: number,
  scope: LibraryScope,
  concepts?: ConceptGroups,
  workIds?: string[],
  /** Non-zero: only passages whose discourse mask shares a bit with it. */
  functionMask = 0,
): CandidateEvidence[] {
  const results: CandidateEvidence[] = [];
  const libraryFilter = ftsScopeFilter(scope);
  const workIdFilter = buildWorkIdFilter(workIds);
  const functionFilter = functionMask !== 0 ? "AND (rv.discourse_mask & ?) != 0" : "";
  const scopeParams = [...libraryFilter.params, ...workIdFilter.params, ...(functionMask !== 0 ? [functionMask] : [])];
  const stmt = sqlite.prepare(`
    SELECT rv.id, rv.object_id, rv.work_id, rv.object_type,
           rv.view_type, rv.content, rv.page_num,
           rv.discourse_mask,
           eo.caption, w.source_mode
    FROM retrieval_views_fts fts
    JOIN retrieval_views rv ON rv.rowid = fts.rowid
    JOIN evidence_objects eo ON eo.id = rv.object_id
    JOIN works w ON w.id = rv.work_id
    WHERE retrieval_views_fts MATCH ?
      ${libraryFilter.clause}
      ${workIdFilter.clause}
      ${functionFilter}
    ORDER BY rank
    LIMIT ?
  `);

  for (const phrase of phrases) {
    const trimmed = phrase.trim();
    const words = extractFtsOrTerms(trimmed);
    if (words.length === 0) continue;
    let rows = cascadeFts(stmt, ftsPhraseLevels(words, concepts), scopeParams, limit, trimmed);
    if (rows.length === 0 && concepts != null && concepts.length > 0)
      rows = cascadeFts(stmt, [words.join(" OR ")], scopeParams, limit, trimmed);
    results.push(...ftsRowsToCandidates(rows));
  }

  return results;
}

/**
 * Concept-only FTS route for cross-language recall. When a question's context words do not
 * occur in a paper's language (e.g. a Chinese body with English entity names), only the
 * concept terms — English or aligned source-language alternatives — can match.
 */
export function ftsEntitySearch(
  concepts: ConceptGroups,
  limit: number,
  scope: LibraryScope,
  workIds?: string[],
): CandidateEvidence[] {
  if (concepts.length === 0 || (scope !== "all" && scope.length === 0)) return [];
  const libraryFilter = ftsScopeFilter(scope);
  const workIdFilter = buildWorkIdFilter(workIds);
  const stmt = sqlite.prepare(`
    SELECT rv.id, rv.object_id, rv.work_id, rv.object_type,
           rv.view_type, rv.content, rv.page_num,
           rv.discourse_mask,
           eo.caption, w.source_mode
    FROM retrieval_views_fts fts
    JOIN retrieval_views rv ON rv.rowid = fts.rowid
    JOIN evidence_objects eo ON eo.id = rv.object_id
    JOIN works w ON w.id = rv.work_id
    WHERE retrieval_views_fts MATCH ?
      ${libraryFilter.clause}
      ${workIdFilter.clause}
    ORDER BY rank
    LIMIT ?
  `);
  const levels = relaxationLadder(concepts).map(ftsConceptClause);
  return ftsRowsToCandidates(
    cascadeFts(stmt, levels, [...libraryFilter.params, ...workIdFilter.params], limit, "concepts"),
  );
}
