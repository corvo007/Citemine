import { z } from "zod";
import { sqlite, db, getLanceDb } from "@/DB/Client";
import { retrievalViews, works, journalQualityCache, libraryWorks } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { eq, inArray } from "drizzle-orm";
import { TIER_LABELS } from "@/Services/Query/Evidence";
import { rrfFuse } from "@/Services/Query/RRF";
import { filterShortChunks, filterEvidenceCandidates } from "@/Services/Query/EvidenceQuality";
import { completeTableEvidence } from "@/Services/Query/TableEvidence";
import { bestViewPerObject } from "@/Services/Query/CandidateFusion";
import { rerank } from "@/Services/Query/Reranker";
import { uniqueQueryTexts, uniqueRouteCandidates } from "@/Lib/QueryRoutes";
import { ftsConceptClause, localConceptGroups, relaxationLadder, type ConceptGroups } from "@/Lib/LexicalConcepts";
import { withRetry } from "@/Lib/Retry";
import { createEmbeddingProvider } from "@/Providers/Embedding/Factory";
import { getSettings } from "@/Services/Settings";
import {
  getEmbeddingCompatibility,
  captureEmbeddingRead,
  assertEmbeddingReadUnchanged,
} from "@/Services/Ingestion/EmbeddingProvenance";
import { log } from "@/Lib/Logger";
import { getReadTableName } from "@/Lib/EmbeddingTableRouter";
import type { CandidateEvidence, QueryPlan, QueryFilters } from "@/Types/Query";
import type { RetrievalConfig } from "@/Types/Settings";
import { nullTracer, PID, type Tracer } from "@/Lib/Pipeline/Tracer";
import { objectTypeSchema, viewTypeSchema, sourceModeSchema } from "@/Types/Retrieval";
import { getLocalSearchSettingsIdentity, assertLocalSearchSettingsUnchanged } from "@/Services/Query/LocalSearchPolicy";

function getWorkIdsForLibrary(libraryId: string): Set<string> {
  const rows = db
    .select({ workId: libraryWorks.workId })
    .from(libraryWorks)
    .where(eq(libraryWorks.libraryId, libraryId))
    .all();
  return new Set(rows.map((r) => r.workId));
}

function getWorkIdsForLibraries(libraryIds: string[]): Set<string> {
  if (libraryIds.length === 0) return new Set();
  const rows = db
    .select({ workId: libraryWorks.workId })
    .from(libraryWorks)
    .where(inArray(libraryWorks.libraryId, libraryIds))
    .all();
  return new Set(rows.map((r) => r.workId));
}

export interface LocalRetrievalOptions {
  filters?: QueryFilters;
  onDegradation?: (msg: string) => void;
  /** Search across multiple libraries (default: current library) */
  libraryIds?: string[];
  retrievalConfig?: RetrievalConfig;
  signal?: AbortSignal;
  /** Filter results to specific paper IDs */
  paperIds?: string[];
  /** Max results to return */
  topK?: number;
  /** Skip ANN, use FTS only (e.g. during reindex) */
  ftsOnly?: boolean;
  /** Rerank the recalled evidence before truncating to topK. */
  rerank?: boolean;
  /** Return every recalled candidate, untruncated, for a caller that reranks a combined pool. */
  allCandidates?: boolean;
  tracer?: Tracer;
}

/** Dual-path recall → RRF → object dedup and evidence quality → metadata filters → optional rerank. */
export async function localRetrieval(plan: QueryPlan, opts: LocalRetrievalOptions = {}): Promise<CandidateEvidence[]> {
  const { filters, onDegradation, signal, paperIds, topK } = opts;
  const currentSettings = getSettings();
  const searchConfigIdentity = getLocalSearchSettingsIdentity();
  const retrieval = opts.retrievalConfig ?? currentSettings.retrieval;
  const outputK = topK ?? retrieval.maxCandidates;
  const recallLimit = Math.max(outputK, retrieval.maxCandidates);
  const libraryIds = opts.libraryIds ?? [getCurrentLibraryId()];
  signal?.throwIfAborted();
  if (libraryIds.length === 0 || paperIds?.length === 0) return [];
  assertLocalSearchSettingsUnchanged(searchConfigIdentity);
  const compatibility = getEmbeddingCompatibility(currentSettings.embedding, currentSettings.retrieval.skipImages);
  const ftsOnly = opts.ftsOnly === true || !compatibility.compatible;
  const embeddingSnapshot = ftsOnly
    ? null
    : captureEmbeddingRead(currentSettings.embedding, currentSettings.retrieval.skipImages);
  if (!compatibility.compatible) {
    const message = `${compatibility.reason} Using keyword search only.`;
    log.warn({ module: "Retrieval" }, message);
    onDegradation?.(message);
    opts.tracer?.event("fts_only_degradation", { attrs: { reason: "embedding_provenance_unverified_or_changed" } });
  }

  // Queries from plan
  const concepts = localConceptGroups(plan);
  const ftsQueries = uniqueQueryTexts([...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])]);
  const annQueryTexts = uniqueQueryTexts([plan.originalQuestion, ...plan.rewrites, ...(plan.nativeRewrites ?? [])]);

  // Embed queries once, reuse vectors for all libraries
  let sharedVectors: number[][] | null = null;
  if (annQueryTexts.length > 0 && embeddingSnapshot != null) {
    try {
      const embedStart = Date.now();
      const provider = createEmbeddingProvider(embeddingSnapshot.config);
      sharedVectors = await withRetry(() => provider.embedBatch(annQueryTexts, "query", signal), {
        label: "query embedding",
        signal,
      });
      log.debug({ module: "Retrieval" }, `Query embed ${annQueryTexts.length} texts: ${Date.now() - embedStart}ms`);
    } catch (err) {
      signal?.throwIfAborted();
      if (err instanceof Error && err.name === "AbortError") throw err;
      log.warn({ module: "Retrieval" }, `Query embedding failed, degrading to FTS-only: ${(err as Error).message}`);
      onDegradation?.("Query embedding failed, using FTS-only results");
    }
  }
  if (embeddingSnapshot != null) verifyEmbeddingRead(embeddingSnapshot);

  // When paperIds specified, narrow both ANN and FTS to those papers (pre-filter).
  // Without this, global limit=topK returns top-K across the entire library,
  // and post-hoc paperIds filtering yields 0 results for targeted searches.
  // Intersect with library workIds as defense — paperIds must be in the library.
  const libraryWorkIds = getWorkIdsForLibraries(libraryIds);
  const hasPaperScope = paperIds != null && paperIds.length > 0;
  const annWorkIdFilter = hasPaperScope ? new Set(paperIds.filter((id) => libraryWorkIds.has(id))) : libraryWorkIds;
  const ftsWorkIds = hasPaperScope ? paperIds : undefined;
  if (annWorkIdFilter.size === 0) return [];

  // Keep each independent query as its own route so only repeated views within it lose votes.
  const searchStart = Date.now();
  const [ftsResult, annResult] = await Promise.allSettled([
    Promise.all(
      ftsQueries.map(async (query) => {
        signal?.throwIfAborted();
        return ftsSearchMulti([query], recallLimit, libraryIds, concepts, ftsWorkIds);
      }),
    ),
    Promise.all(
      (sharedVectors ?? []).map(async (vector) => {
        signal?.throwIfAborted();
        return annSearchWithVectors([vector], recallLimit, annWorkIdFilter);
      }),
    ),
  ]);
  signal?.throwIfAborted();
  if (embeddingSnapshot != null) verifyEmbeddingRead(embeddingSnapshot);
  if (ftsResult.status === "rejected") throw ftsResult.reason;
  if (annResult.status === "rejected" && annResult.reason instanceof Error && annResult.reason.name === "AbortError")
    throw annResult.reason;
  const allFts = ftsResult.value.map(uniqueRouteCandidates);
  const allAnn: CandidateEvidence[][] = [];
  if (annResult.status === "fulfilled") {
    allAnn.push(...annResult.value.map(uniqueRouteCandidates));
  } else {
    log.warn({ module: "Retrieval" }, `ANN search failed, degrading to FTS-only: ${annResult.reason}`);
    onDegradation?.("ANN search failed, using FTS-only results");
  }
  log.debug({ module: "Retrieval" }, `FTS+ANN across ${libraryIds.length} libs: ${Date.now() - searchStart}ms`);

  const fuseStart = Date.now();
  const fused = rrfFuse([...allFts, ...allAnn], retrieval.rrfK, [
    ...allFts.map(() => retrieval.ftsWeight),
    ...allAnn.map(() => retrieval.annWeight),
  ]);
  await fillContent(fused);
  const complete = completeTableEvidence(fused, signal);
  let results = bestViewPerObject(filterEvidenceCandidates(filterShortChunks(complete), signal));
  log.debug({ module: "Retrieval" }, `RRF+fill: ${Date.now() - fuseStart}ms, ${results.length} results`);

  // Metadata filters
  if (filters != null) {
    results = applyFiltersWithRelaxation(results, filters, onDegradation);
  }

  signal?.throwIfAborted();
  assertLocalSearchSettingsUnchanged(searchConfigIdentity);
  if (opts.rerank === true) results = await rerank(plan.originalQuestion.trim(), results, signal, opts.tracer);
  signal?.throwIfAborted();
  assertLocalSearchSettingsUnchanged(searchConfigIdentity);

  if (embeddingSnapshot != null) verifyEmbeddingRead(embeddingSnapshot);
  assertLocalSearchSettingsUnchanged(searchConfigIdentity);
  return opts.allCandidates === true ? results : results.slice(0, outputK);
}

function verifyEmbeddingRead(snapshot: ReturnType<typeof captureEmbeddingRead>): void {
  const current = getSettings();
  assertEmbeddingReadUnchanged(snapshot, current.embedding, current.retrieval.skipImages);
}

// --- Exported building blocks for overlapped pipeline ---

export {
  ftsSearch,
  ftsSearchMulti,
  ftsEntitySearch,
  annSearch,
  annSearchWithVectors,
  fillContent,
  applyFilters,
  applyFiltersWithRelaxation,
};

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

function ftsSearch(phrases: string[], limit: number, libraryId: string, concepts?: ConceptGroups): CandidateEvidence[] {
  return ftsSearchMulti(phrases, limit, [libraryId], concepts);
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
function ftsSearchMulti(
  phrases: string[],
  limit: number,
  libraryIds: string[],
  concepts?: ConceptGroups,
  workIds?: string[],
): CandidateEvidence[] {
  const results: CandidateEvidence[] = [];
  const libraryFilter =
    libraryIds.length > 0
      ? `AND rv.work_id IN (SELECT work_id FROM library_works WHERE library_id IN (${libraryIds.map(() => "?").join(",")}))`
      : "";
  const workIdFilter =
    workIds != null && workIds.length > 0 ? `AND rv.work_id IN (${workIds.map(() => "?").join(",")})` : "";
  const scopeParams = [...libraryIds, ...(workIds != null && workIds.length > 0 ? workIds : [])];
  const stmt = sqlite.prepare(`
    SELECT rv.id, rv.object_id, rv.work_id, rv.object_type,
           rv.view_type, rv.content, rv.page_num,
           eo.caption, w.source_mode
    FROM retrieval_views_fts fts
    JOIN retrieval_views rv ON rv.rowid = fts.rowid
    JOIN evidence_objects eo ON eo.id = rv.object_id
    JOIN works w ON w.id = rv.work_id
    WHERE retrieval_views_fts MATCH ?
      ${libraryFilter}
      ${workIdFilter}
    ORDER BY rank
    LIMIT ?
  `);

  for (const phrase of phrases) {
    const trimmed = phrase.trim();
    const words = trimmed
      .split(/\s+/)
      .filter((w) => w.length > 0)
      .map((w) => `"${w.replace(/"/g, '""')}"`);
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
function ftsEntitySearch(concepts: ConceptGroups, limit: number, libraryId: string): CandidateEvidence[] {
  if (concepts.length === 0) return [];
  const stmt = sqlite.prepare(`
    SELECT rv.id, rv.object_id, rv.work_id, rv.object_type,
           rv.view_type, rv.content, rv.page_num,
           eo.caption, w.source_mode
    FROM retrieval_views_fts fts
    JOIN retrieval_views rv ON rv.rowid = fts.rowid
    JOIN evidence_objects eo ON eo.id = rv.object_id
    JOIN works w ON w.id = rv.work_id
    WHERE retrieval_views_fts MATCH ?
      AND rv.work_id IN (SELECT work_id FROM library_works WHERE library_id = ?)
    ORDER BY rank
    LIMIT ?
  `);
  const levels = relaxationLadder(concepts).map(ftsConceptClause);
  return ftsRowsToCandidates(cascadeFts(stmt, levels, [libraryId], limit, "concepts"));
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
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  const trimmed = queryTexts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (trimmed.length === 0) return [];
  signal?.throwIfAborted();
  const settings = getSettings();
  const embeddingSnapshot = captureEmbeddingRead(settings.embedding, settings.retrieval.skipImages);
  const provider = createEmbeddingProvider(embeddingSnapshot.config);

  const t = tracer ?? nullTracer;
  const embedSpan = t.startSpan("ann_embed", {
    kind: "embedding",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { queryCount: trimmed.length },
  });
  let vectors: number[][];
  try {
    vectors = await withRetry(
      () =>
        provider.embedBatch(trimmed, "query", signal, (usage) => {
          embedSpan.setAttr("input_tokens", usage.inputTokens);
        }),
      { label: "batch embedding", signal },
    );
  } catch (err) {
    embedSpan.setStatus("error");
    throw err;
  } finally {
    embedSpan.end();
  }
  signal?.throwIfAborted();
  verifyEmbeddingRead(embeddingSnapshot);

  const lanceSpan = t.startSpan("ann_lance", {
    kind: "retriever",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { queryCount: trimmed.length },
  });
  try {
    const workIds = getWorkIdsForLibrary(libraryId);
    const results = await annSearchWithVectors(vectors, limit, workIds);
    signal?.throwIfAborted();
    verifyEmbeddingRead(embeddingSnapshot);
    lanceSpan.setAttr("resultCount", results.length);
    return results;
  } catch (err) {
    lanceSpan.setStatus("error");
    throw err;
  } finally {
    lanceSpan.end();
  }
}

/** ANN search with pre-computed vectors. Empty workIdFilter returns empty results (no matching papers). */
async function annSearchWithVectors(
  vectors: number[][],
  limit: number,
  workIdFilter: Set<string>,
): Promise<CandidateEvidence[]> {
  // Empty filter means the library has no papers — return empty, not global search
  if (workIdFilter.size === 0) return [];

  const lanceDb = await getLanceDb();
  const tableName = getReadTableName();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes(tableName)) return [];

  const table = await lanceDb.openTable(tableName);
  const idList = [...workIdFilter].map((id) => `'${id.replace(/'/g, "''")}'`).join(",");
  const whereClause = `workId IN (${idList})`;
  const perVector = await Promise.all(
    vectors.map((vector) => table.search(vector).limit(limit).where(whereClause).toArray()),
  );

  const allResults: CandidateEvidence[] = [];
  for (const raw of perVector) {
    const results = annResultArraySchema.parse(raw);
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
      log.warn({ module: "Retrieval" }, `Missing content for viewId=${c.viewId}, candidate will be excluded`);
      // content stays "" → caller filters out empty-content candidates
    }
  }
}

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
      worksData.map((w) => w.journal?.toLowerCase().trim()).filter((j): j is string => j != null && j.length > 0),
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
    if (w.journal != null) workJournalNorm.set(w.id, w.journal.toLowerCase().trim());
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

    // Journal quality filters (use pre-normalized journal name from prefetch)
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

function applyFilters(candidates: CandidateEvidence[], filters: QueryFilters): CandidateEvidence[] {
  const meta = prefetchFilterMetadata(candidates);
  return applyFiltersWithMeta(candidates, filters, meta);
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
function applyFiltersWithRelaxation(
  candidates: CandidateEvidence[],
  filters: QueryFilters,
  onDegradation?: (msg: string) => void,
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
      onDegradation?.(`Quality filter relaxed: ${from} → ${to} (${relaxed.length} results)`);
      return relaxed;
    }
  }

  // Try with no quality filter at all
  const noQuality = applyFiltersWithMeta(candidates, { ...filters, minSourceQuality: undefined }, meta);
  if (noQuality.length > 0) {
    onDegradation?.(`Quality filter removed entirely (${noQuality.length} results)`);
    return noQuality;
  }

  onDegradation?.("No results even after filter relaxation");
  return [];
}

export { filterShortChunks, filterEvidenceCandidates } from "@/Services/Query/EvidenceQuality";
