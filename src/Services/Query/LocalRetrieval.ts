import { z } from "zod";
import { sqlite, db, getLanceDb } from "@/DB/Client";
import { retrievalViews, works, journalQualityCache, libraryWorks } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { eq, inArray } from "drizzle-orm";
import { TIER_LABELS } from "@/Services/Query/Evidence";
import { rrfFuse } from "@/Services/Query/RRF";
import { withRetry } from "@/Lib/Retry";
import { getEmbeddingProvider } from "@/Services/ProviderInstances";
import { getSettings } from "@/Services/Settings";
import { log } from "@/Lib/Logger";
import { getReadTableName } from "@/Lib/EmbeddingTableRouter";
import type { CandidateEvidence, QueryPlan, QueryFilters } from "@/Types/Query";
import type { RetrievalConfig } from "@/Types/Settings";
import { nullTracer, PID, type Tracer } from "@/Lib/Pipeline/Tracer";
import { objectTypeSchema, viewTypeSchema, sourceModeSchema } from "@/Types/Retrieval";
import { isElasticBackend, ElasticSearchError } from "@/Services/Query/Search/ElasticClient";
import { elasticLexicalSearch, elasticVectorSearch } from "@/Services/Query/Search/ElasticBackend";
import { assertElasticProjectionFresh, withFreshElasticProjection } from "@/Services/Query/Search/ProjectionGuard";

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
}

/** Dual-path local retrieval: FTS5 + LanceDB ANN → RRF fusion */
export async function localRetrieval(plan: QueryPlan, opts: LocalRetrievalOptions = {}): Promise<CandidateEvidence[]> {
  const { filters, onDegradation, signal, paperIds, topK } = opts;
  const retrieval = opts.retrievalConfig ?? getSettings().retrieval;
  const limit = topK ?? retrieval.maxCandidates;
  const libraryIds = opts.libraryIds ?? [getCurrentLibraryId()];
  signal?.throwIfAborted();
  if (libraryIds.length === 0 || paperIds?.length === 0) return [];
  const elastic = isElasticBackend();
  const backendIdentity = elastic ? await assertElasticProjectionFresh(signal) : "legacy";

  // Queries from plan
  const ftsQueries = [...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])];
  const annQueries = [plan.originalQuestion, ...plan.rewrites, ...(plan.nativeRewrites ?? [])];

  // Embed queries once, reuse vectors for all libraries
  const annQueryTexts = annQueries.map((t) => t.trim()).filter((t) => t.length > 0);
  let sharedVectors: number[][] | null = null;
  if (annQueryTexts.length > 0 && opts.ftsOnly !== true) {
    try {
      const embedStart = Date.now();
      sharedVectors = await withRetry(() => getEmbeddingProvider().embedBatch(annQueryTexts, "query", signal), {
        label: "query embedding",
        signal,
      });
      log.debug({ module: "Retrieval" }, `Query embed ${annQueryTexts.length} texts: ${Date.now() - embedStart}ms`);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      log.warn({ module: "Retrieval" }, `Query embedding failed, degrading to FTS-only: ${(err as Error).message}`);
      onDegradation?.("Query embedding failed, using FTS-only results");
    }
  }

  // When paperIds specified, narrow both ANN and FTS to those papers (pre-filter).
  // Without this, global limit=topK returns top-K across the entire library,
  // and post-hoc paperIds filtering yields 0 results for targeted searches.
  // Intersect with library workIds as defense — paperIds must be in the library.
  const libraryWorkIds = getWorkIdsForLibraries(libraryIds);
  const hasPaperScope = paperIds != null && paperIds.length > 0;
  const annWorkIdFilter = hasPaperScope ? new Set(paperIds.filter((id) => libraryWorkIds.has(id))) : libraryWorkIds;
  const ftsWorkIds = hasPaperScope ? paperIds : undefined;

  // Single-pass search across all libraries (FTS + ANN in parallel)
  const searchStart = Date.now();
  const [ftsResult, annResult] = await Promise.allSettled([
    elastic
      ? elasticLexicalSearch(
          ftsQueries,
          limit,
          { libraryIds, workIds: [...annWorkIdFilter] },
          plan.coreEntities,
          signal,
        )
      : (async () => ftsSearchMulti(ftsQueries, limit, libraryIds, plan.coreEntities, ftsWorkIds))(),
    sharedVectors == null
      ? Promise.resolve([])
      : elastic
        ? elasticVectorSearch(sharedVectors, limit, { libraryIds, workIds: [...annWorkIdFilter] }, signal)
        : annSearchWithVectors(sharedVectors, limit, annWorkIdFilter),
  ]);
  signal?.throwIfAborted();
  for (const result of [ftsResult, annResult]) {
    if (
      result.status === "rejected" &&
      (elastic || (result.reason instanceof Error && result.reason.name === "AbortError"))
    )
      throw result.reason;
  }
  const allFts = [ftsResult.status === "fulfilled" ? ftsResult.value : []];
  const allAnn: CandidateEvidence[][] = [];
  if (annResult.status === "fulfilled") {
    allAnn.push(annResult.value);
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
  let results = filterShortChunks(fused);
  log.debug({ module: "Retrieval" }, `RRF+fill: ${Date.now() - fuseStart}ms, ${results.length} results`);

  // Metadata filters
  if (filters != null) {
    results = applyFiltersWithRelaxation(results, filters, onDegradation);
  }

  if (elastic && (await assertElasticProjectionFresh(signal)) !== backendIdentity) {
    throw new ElasticSearchError("ES projection generation changed during retrieval; retry the query");
  }
  return results.slice(0, limit);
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

function ftsSearch(phrases: string[], limit: number, libraryId: string, coreEntities?: string[]): CandidateEvidence[] {
  return ftsSearchMulti(phrases, limit, [libraryId], coreEntities);
}

/**
 * Build an FTS5 query with entity-aware AND/OR logic.
 * When coreEntities are provided, uses: (entity1 AND entity2) AND (context1 OR context2 OR ...)
 * Falls back to pure OR when no entities match or none provided.
 */
function buildFtsQuery(words: string[], entityTokenSet?: Set<string>): string {
  if (words.length === 0) return "";

  if (entityTokenSet == null || entityTokenSet.size === 0) {
    return words.join(" OR ");
  }

  const entityWords: string[] = [];
  const contextWords: string[] = [];

  for (const w of words) {
    // Strip FTS5 quoting to compare against entity tokens
    const clean = w.replace(/"/g, "").toLowerCase();
    if (entityTokenSet.has(clean)) {
      entityWords.push(w);
    } else {
      contextWords.push(w);
    }
  }

  if (entityWords.length === 0) return words.join(" OR ");
  if (contextWords.length === 0) return entityWords.join(" AND ");

  return `(${entityWords.join(" AND ")}) AND (${contextWords.join(" OR ")})`;
}

/** FTS search across libraries. workIds narrows to specific papers (pre-filter). */
function ftsSearchMulti(
  phrases: string[],
  limit: number,
  libraryIds: string[],
  coreEntities?: string[],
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

  // Expand multi-word entities into individual tokens for matching.
  // "CRISPR-Cas9" → {"crispr-cas9"}, "PD-1 inhibitor" → {"pd-1", "inhibitor"}
  const entityTokenSet =
    coreEntities != null && coreEntities.length > 0
      ? new Set(
          coreEntities.flatMap((e) =>
            e
              .toLowerCase()
              .split(/\s+/)
              .filter((t) => t.length > 0),
          ),
        )
      : undefined;

  for (const phrase of phrases) {
    // Skip empty/whitespace-only phrases
    const trimmed = phrase.trim();
    if (trimmed.length === 0) continue;

    const words = trimmed
      .split(/\s+/)
      .filter((w) => w.length > 0)
      .map((w) => `"${w.replace(/"/g, '""')}"`);
    if (words.length === 0) continue;

    // Entity-aware AND/OR: core entities use AND, context words use OR
    const ftsQuery = buildFtsQuery(words, entityTokenSet);

    let rows: FtsRow[];
    try {
      rows = ftsRowArraySchema.parse(stmt.all(ftsQuery, ...scopeParams, limit));
    } catch (err) {
      log.warn({ module: "Retrieval" }, `FTS query failed for "${trimmed}": ${(err as Error).message}`);
      continue;
    }

    // AND→OR fallback: if AND query returned 0 results, retry with pure OR
    if (rows.length === 0 && coreEntities != null && coreEntities.length > 0) {
      const fallbackQuery = words.join(" OR ");
      try {
        rows = ftsRowArraySchema.parse(stmt.all(fallbackQuery, ...scopeParams, limit));
        if (rows.length > 0) {
          log.debug({ module: "Retrieval" }, `FTS AND→OR fallback for "${trimmed}": ${rows.length} results`);
        }
      } catch {
        // Fallback also failed — skip this phrase
        continue;
      }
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

/**
 * Standalone coreEntities FTS search — a separate retrieval path for cross-language recall.
 * When a user searches for "apoferritin drug delivery in cancer therapy" and the library
 * contains Chinese papers with English titles, the AND query fails because context words
 * (drug, delivery, cancer) don't match Chinese text. This function searches for just the
 * entity names, producing an independent ranked list for RRF fusion.
 */
function ftsEntitySearch(entities: string[], limit: number, libraryId: string): CandidateEvidence[] {
  if (entities.length === 0) return [];

  const entityQuery = entities.map((e) => `"${e.replace(/"/g, '""')}"`).join(" AND ");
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

  try {
    const rows = ftsRowArraySchema.parse(stmt.all(entityQuery, libraryId, limit));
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
  } catch (err) {
    log.warn({ module: "Retrieval" }, `FTS entity-only search failed: ${(err as Error).message}`);
    return [];
  }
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
  useElastic = false,
): Promise<CandidateEvidence[]> {
  const trimmed = queryTexts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (trimmed.length === 0) return [];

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
        getEmbeddingProvider().embedBatch(trimmed, "query", signal, (usage) => {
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

  const lanceSpan = t.startSpan(useElastic ? "ann_elasticsearch" : "ann_lance", {
    kind: "retriever",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { queryCount: trimmed.length },
  });
  try {
    const workIds = getWorkIdsForLibrary(libraryId);
    const results = useElastic
      ? await withFreshElasticProjection(
          () => elasticVectorSearch(vectors, limit, { libraryIds: [libraryId], workIds: [...workIds] }, signal),
          signal,
        )
      : await annSearchWithVectors(vectors, limit, workIds);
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

// --- Chunk quality filter ---

import { isLikelyHeading, isNonEvidenceSection, isReferenceContent } from "@/Lib/ChunkFilter";

const MIN_TABLE_CHARS = 20;
/** Minimum body length (after stripping context prefix) for text chunks.
 *  Catches table cell fragments ("TABLE 1.: 21"), orphaned numbers, etc. */
const MIN_TEXT_BODY_CHARS = 30;

/**
 * Strip the contextual prefix ("Paper Title > Section Heading: ") added by buildContextPrefix.
 */
function stripContextPrefix(content: string): string {
  const idx = content.lastIndexOf("> ");
  return idx >= 0 ? content.slice(idx + 2).trimStart() : content;
}

/**
 * Remove chunks that are not useful evidence: empty, too short, or section headings.
 * Tables use a lower size threshold (table markdown can be terse but still informative).
 * Exported so QueryExecutor can reuse without duplicating the logic.
 */
export function filterShortChunks(candidates: CandidateEvidence[]): CandidateEvidence[] {
  return candidates.filter((c) => {
    if (c.content.length === 0) return false;

    // Tables: only filter by minimum size
    if (c.objectType === "table") {
      return c.content.replace(/[\s|.\-:]/g, "").length >= MIN_TABLE_CHARS;
    }

    // caption_text from text regions are almost always section headings
    // (8000+ in a typical library). Table/chart/image captions are kept —
    // they contain useful info like "Figure 3: Dose-response curve...".
    if (c.viewType === "caption_text" && c.objectType === "text") {
      return !isLikelyHeading(c.content);
    }

    // lexical_text: strip contextual prefix then check for heading / reference patterns
    const body = stripContextPrefix(c.content);
    if (body.length < MIN_TEXT_BODY_CHARS) return false;
    if (isLikelyHeading(body)) return false;
    if (isNonEvidenceSection(body)) return false;
    if (isReferenceContent(body)) return false;

    return true;
  });
}
