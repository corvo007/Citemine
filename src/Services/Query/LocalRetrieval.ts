import { z } from "zod";
import { discourseMaskOf, type DiscourseFunction } from "@/Types/Discourse";
import { sqlite, db, getLanceDb } from "@/DB/Client";
import { retrievalViews, works, journalQualityCache, libraryWorks } from "@/DB/Schema";
import { listOrphanWorkIds } from "@/Services/Ingestion/IngestionRepository";
import { and, inArray } from "drizzle-orm";
import { TIER_LABELS } from "@/Lib/Evidence/EvidenceScore";
import { rrfFuse } from "@/Services/Query/RRF";
import { filterShortChunks, filterEvidenceCandidates } from "@/Services/Query/EvidenceQuality";
import { completeTableEvidence } from "@/Services/Query/TableEvidence";
import { bestViewPerObject } from "@/Services/Query/CandidateFusion";
import { rerank } from "@/Services/Query/Reranker";
import { uniqueQueryTexts, uniqueRouteCandidates } from "@/Lib/Query/RouteDedup";
import {
  ftsConceptClause,
  localConceptGroups,
  relaxationLadder,
  type ConceptGroups,
} from "@/Lib/Query/LexicalConcepts";
import { createEmbeddingProvider } from "@/Providers/Embedding/Factory";
import { getSettings } from "@/Services/Settings";
import {
  getEmbeddingCompatibility,
  captureEmbeddingRead,
  assertEmbeddingReadUnchanged,
  hasIndexedText,
  type EmbeddingReadSnapshot,
} from "@/Services/Ingestion/EmbeddingProvenance";
import { log } from "@/Lib/Logger";
import { getReadTableName } from "@/Lib/Vector/EmbeddingTableRouter";
import type { CandidateEvidence, QueryPlan, QueryFilters } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import type { RetrievalConfig } from "@/Types/Settings";
import { nullTracer, PID, type Tracer } from "@/Lib/Pipeline/Tracer";
import { objectTypeSchema, viewTypeSchema, sourceModeSchema } from "@/Types/Retrieval";
import type { LibraryScope } from "@/Types/Library";
import { lanceInFilter } from "@/Lib/Vector/LanceFilter";
import { journalQualityKey } from "@/Lib/Paper/MetadataText";

/** The works a scope reads, narrowed to paperIds; every library unnarrowed is never listed (annScopeFilter). */
function scopedWorkIds(scope: LibraryScope, paperIds?: string[]): string[] {
  if (scope !== "all" && scope.length === 0) return [];
  return db
    .selectDistinct({ workId: libraryWorks.workId })
    .from(libraryWorks)
    .where(
      and(
        scope === "all" ? undefined : inArray(libraryWorks.libraryId, scope),
        paperIds != null ? inArray(libraryWorks.workId, paperIds) : undefined,
      ),
    )
    .all()
    .map((row) => row.workId);
}

/**
 * The LanceDB filter for a scope, or null when no paper is in it. Every library reads the whole table
 * (`where` undefined) but for papers removed from their last library this session, which keep their
 * vectors until the startup cleanup; no other vector outlives its work (cleanupLanceDbForWorks).
 * Listing all 2.3k work ids instead cost ~1 ms to build and ~12 ms more per search.
 */
function annScopeFilter(scope: LibraryScope, paperIds?: string[]): { where: string | undefined } | null {
  if (scope === "all" && paperIds == null) {
    const orphans = listOrphanWorkIds();
    return { where: orphans.length === 0 ? undefined : `NOT (${lanceInFilter("workId", orphans)})` };
  }
  const workIds = scopedWorkIds(scope, paperIds);
  return workIds.length === 0 ? null : { where: lanceInFilter("workId", workIds) };
}

/** The FTS clause keeping a view in scope: any library tags its paper, or one of the named ones does. */
function ftsScopeFilter(scope: LibraryScope): { clause: string; params: string[] } {
  if (scope === "all")
    return { clause: "AND EXISTS (SELECT 1 FROM library_works lw WHERE lw.work_id = rv.work_id)", params: [] };
  return {
    clause: `AND rv.work_id IN (SELECT work_id FROM library_works WHERE library_id IN (${scope.map(() => "?").join(",")}))`,
    params: scope,
  };
}

export interface LocalRetrievalOptions {
  filters?: QueryFilters;
  onDegradation?: (notice: ProgressLine) => void;
  /** The libraries searched: every library, or the named ones. */
  scope: LibraryScope;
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
  /** Keep only passages in which the discourse classifier labelled a sentence with one of these functions. */
  sentenceFunctions?: readonly DiscourseFunction[];
  tracer?: Tracer;
}

/**
 * With a sentence-function filter, keyword recall asks only for labelled passages (a condition of its
 * query). Vector recall cannot (the vector store has no labels), and the filter keeps a minority of what
 * it returns (a twentieth to a half, by function and topic), so it goes this many times deeper first.
 */
const FUNCTION_FILTER_ANN_RECALL = 5;

/** Dual-path recall → RRF → object dedup and evidence quality → metadata filters → optional rerank. */
export async function localRetrieval(plan: QueryPlan, opts: LocalRetrievalOptions): Promise<CandidateEvidence[]> {
  const { filters, onDegradation, signal, paperIds, topK, scope } = opts;
  const currentSettings = getSettings();
  const retrieval = opts.retrievalConfig ?? currentSettings.retrieval;
  const outputK = topK ?? retrieval.maxCandidates;
  const recallLimit = Math.max(outputK, retrieval.maxCandidates);
  const functionMask = discourseMaskOf(opts.sentenceFunctions ?? []);
  const annLimit = functionMask === 0 ? recallLimit : recallLimit * FUNCTION_FILTER_ANN_RECALL;
  signal?.throwIfAborted();
  if ((scope !== "all" && scope.length === 0) || paperIds?.length === 0) return [];
  const compatibility = getEmbeddingCompatibility(currentSettings.embedding, currentSettings.retrieval.skipImages);
  const ftsOnly = opts.ftsOnly === true || !compatibility.compatible;
  const embeddingSnapshot = ftsOnly
    ? null
    : captureEmbeddingRead(currentSettings.embedding, currentSettings.retrieval.skipImages);
  // A corpus with no indexed text has no vectors yet; that is not a mismatch to reindex.
  if (!compatibility.compatible && hasIndexedText()) {
    const message = `${compatibility.reason} Using keyword search only.`;
    log.warn({ module: "Retrieval" }, message);
    onDegradation?.({ code: "keyword_only_index_mismatch", message });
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
      // embedBatch retries each request itself; another layer here made a hang nine attempts
      sharedVectors = await provider.embedBatch(annQueryTexts, "query", signal);
      log.debug({ module: "Retrieval" }, `Query embed ${annQueryTexts.length} texts: ${Date.now() - embedStart}ms`);
    } catch (err) {
      signal?.throwIfAborted();
      if (err instanceof Error && err.name === "AbortError") throw err;
      log.warn({ module: "Retrieval" }, `Query embedding failed, degrading to FTS-only: ${(err as Error).message}`);
      onDegradation?.({ code: "query_embedding_failed", message: "Query embedding failed, using FTS-only results" });
    }
  }

  // When paperIds specified, narrow both ANN and FTS to those papers (pre-filter).
  // Without this, global limit=topK returns top-K across the entire library,
  // and post-hoc paperIds filtering yields 0 results for targeted searches.
  // Intersect with the scope's works as defense — paperIds must be in the scope.
  const ftsWorkIds = paperIds != null && paperIds.length > 0 ? paperIds : undefined;
  const annFilter = annScopeFilter(scope, ftsWorkIds);
  if (annFilter == null) return [];

  // Keep each independent query as its own route so only repeated views within it lose votes.
  const searchStart = Date.now();
  const [ftsResult, annResult] = await Promise.allSettled([
    Promise.all(
      ftsQueries.map(async (query) => {
        signal?.throwIfAborted();
        return ftsSearchMulti([query], recallLimit, scope, concepts, ftsWorkIds, functionMask);
      }),
    ),
    Promise.all(
      (sharedVectors ?? []).map(async (vector) => {
        signal?.throwIfAborted();
        return annSearchWithVectors([vector], annLimit, annFilter.where);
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
    onDegradation?.({ code: "vector_search_failed", message: "ANN search failed, using FTS-only results" });
  }
  const searched = scope === "all" ? "every library" : `${scope.length} libs`;
  log.debug({ module: "Retrieval" }, `FTS+ANN across ${searched}: ${Date.now() - searchStart}ms`);

  const fuseStart = Date.now();
  const fused = rrfFuse([...allFts, ...allAnn], retrieval.rrfK, [
    ...allFts.map(() => retrieval.ftsWeight),
    ...allAnn.map(() => retrieval.annWeight),
  ]);
  await fillContent(fused);
  const complete = completeTableEvidence(fused, signal);
  let results = bestViewPerObject(filterEvidenceCandidates(filterShortChunks(complete), signal));
  log.debug({ module: "Retrieval" }, `RRF+fill: ${Date.now() - fuseStart}ms, ${results.length} results`);
  if (functionMask !== 0) {
    const recalled = results.length;
    results = results
      .filter((candidate) => ((candidate.discourseMask ?? 0) & functionMask) !== 0)
      .slice(0, recallLimit);
    log.debug({ module: "Retrieval" }, `Sentence-function filter kept ${results.length} of ${recalled} passages`);
  }

  // Metadata filters
  if (filters != null) {
    results = applyFiltersWithRelaxation(results, filters, onDegradation);
  }

  signal?.throwIfAborted();
  if (opts.rerank === true) results = await rerank(plan.originalQuestion.trim(), results, signal, opts.tracer);
  signal?.throwIfAborted();
  return opts.allCandidates === true ? results : results.slice(0, outputK);
}

/** Checked once after each ANN read: a reindex cutover between query embedding and the read would mix models. */
function verifyEmbeddingRead(snapshot: EmbeddingReadSnapshot): void {
  const current = getSettings();
  assertEmbeddingReadUnchanged(snapshot, current.embedding, current.retrieval.skipImages);
}

// --- Exported building blocks for overlapped pipeline ---

export { ftsSearch, ftsEntitySearch, annSearch, fillContent, applyFiltersWithRelaxation };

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

function ftsSearch(
  phrases: string[],
  limit: number,
  scope: LibraryScope,
  concepts?: ConceptGroups,
): CandidateEvidence[] {
  return ftsSearchMulti(phrases, limit, scope, concepts);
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
function ftsSearchMulti(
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
  const workIdFilter =
    workIds != null && workIds.length > 0 ? `AND rv.work_id IN (${workIds.map(() => "?").join(",")})` : "";
  const functionFilter = functionMask !== 0 ? "AND (rv.discourse_mask & ?) != 0" : "";
  const scopeParams = [
    ...libraryFilter.params,
    ...(workIds != null && workIds.length > 0 ? workIds : []),
    ...(functionMask !== 0 ? [functionMask] : []),
  ];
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
      ${workIdFilter}
      ${functionFilter}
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
function ftsEntitySearch(concepts: ConceptGroups, limit: number, scope: LibraryScope): CandidateEvidence[] {
  if (concepts.length === 0 || (scope !== "all" && scope.length === 0)) return [];
  const libraryFilter = ftsScopeFilter(scope);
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
    ORDER BY rank
    LIMIT ?
  `);
  const levels = relaxationLadder(concepts).map(ftsConceptClause);
  return ftsRowsToCandidates(cascadeFts(stmt, levels, libraryFilter.params, limit, "concepts"));
}

// --- ANN (LanceDB) ---

/** LanceDB search results: the columns a search reads back, never the 4096-dim vector (16 KB a hit). */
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
const annResultArraySchema = z.array(annResultRowSchema);
const ANN_RESULT_COLUMNS = annResultRowSchema.keyof().options;

async function annSearch(
  queryTexts: string[],
  limit: number,
  scope: LibraryScope,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  const trimmed = queryTexts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (trimmed.length === 0) return [];
  signal?.throwIfAborted();
  const settings = getSettings();
  const embeddingSnapshot = captureEmbeddingRead(settings.embedding, settings.retrieval.skipImages);
  if (embeddingSnapshot == null) return [];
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
    // embedBatch retries each request itself
    vectors = await provider.embedBatch(trimmed, "query", signal, (usage) => {
      embedSpan.setAttr("input_tokens", usage.inputTokens);
    });
  } catch (err) {
    embedSpan.setStatus("error");
    throw err;
  } finally {
    embedSpan.end();
  }
  signal?.throwIfAborted();

  const lanceSpan = t.startSpan("ann_lance", {
    kind: "retriever",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { queryCount: trimmed.length },
  });
  try {
    const filter = annScopeFilter(scope);
    const results = filter == null ? [] : await annSearchWithVectors(vectors, limit, filter.where);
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

/** ANN search with pre-computed vectors, pre-filtered by `where` (annScopeFilter); none reads every vector. */
async function annSearchWithVectors(
  vectors: number[][],
  limit: number,
  where: string | undefined,
): Promise<CandidateEvidence[]> {
  const lanceDb = await getLanceDb();
  const tableName = getReadTableName();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes(tableName)) return [];

  const table = await lanceDb.openTable(tableName);
  const perVector = await Promise.all(
    vectors.map((vector) => {
      const query = table.search(vector).limit(limit).select(ANN_RESULT_COLUMNS);
      return (where == null ? query : query.where(where)).toArray();
    }),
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
    .select({
      id: retrievalViews.id,
      content: retrievalViews.content,
      discourseMask: retrievalViews.discourseMask,
    })
    .from(retrievalViews)
    .where(inArray(retrievalViews.id, viewIds))
    .all();

  const rowMap = new Map(rows.map((r) => [r.id, r]));
  for (const c of needFill) {
    const row = rowMap.get(c.viewId);
    if (row !== undefined) {
      c.content = row.content;
      c.discourseMask = row.discourseMask;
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
function applyFiltersWithRelaxation(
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
