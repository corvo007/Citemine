import { discourseMaskOf, type DiscourseFunction } from "@/Types/Discourse";
import { db } from "@/DB/Client";
import { retrievalViews } from "@/DB/Schema";
import { inArray } from "drizzle-orm";
import { rrfFuse } from "@/Lib/Query/RRF";
import { filterShortChunks, filterEvidenceCandidates } from "@/Services/Query/EvidenceQuality";
import { completeTableEvidence } from "@/Services/Query/TableEvidence";
import { bestViewPerObject } from "@/Lib/Query/CandidateFusion";
import { rerank } from "@/Services/Query/Reranker";
import { uniqueQueryTexts, uniqueRouteCandidates } from "@/Lib/Query/RouteDedup";
import { localConceptGroups } from "@/Lib/Query/LexicalConcepts";
import { createEmbeddingProvider } from "@/Providers/Embedding/Factory";
import { getSettings } from "@/Services/Settings";
import {
  getEmbeddingCompatibility,
  captureEmbeddingRead,
  hasIndexedText,
} from "@/Services/Ingestion/EmbeddingProvenance";
import { log } from "@/Lib/Logger";
import { errorText } from "@/Lib/Errors/ErrorContext";
import type { CandidateEvidence, QueryPlan, QueryFilters } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import type { RetrievalConfig } from "@/Types/Settings";
import { type Tracer } from "@/Lib/Pipeline/Tracer";
import type { LibraryScope } from "@/Types/Library";
import { annScopeFilter } from "@/Services/Query/RetrievalScope";
import { ftsSearchMulti, ftsSearch, ftsEntitySearch } from "@/Services/Query/FtsSearch";
import { annSearchRoutesWithVectors, annSearch, verifyEmbeddingRead } from "@/Services/Query/AnnSearch";
import { applyFiltersWithRelaxation, resolveEligibleWorkIds } from "@/Services/Query/RetrievalFilters";
import { hasActiveFilters } from "@/Lib/Query/MetadataFilter";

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

  // Push metadata filters down to FTS + ANN pre-filtering so ineligible works cannot fill top-K slots
  // and cause false-empty post-hoc filtering. Relaxed work IDs reuse the same relaxation policy.
  let ftsWorkIds = paperIds != null && paperIds.length > 0 ? paperIds : undefined;
  let effectiveFilters = filters;
  let prefilterRelaxed = false;
  if (filters != null && hasActiveFilters(filters)) {
    const prefiltered = resolveEligibleWorkIds(scope, filters, ftsWorkIds, onDegradation);
    if (prefiltered.workIds.length === 0) return [];
    ftsWorkIds = prefiltered.workIds;
    effectiveFilters = prefiltered.effectiveFilters;
    prefilterRelaxed = prefiltered.relaxed;
  }

  const annFilter = annScopeFilter(scope, ftsWorkIds);
  if (annFilter == null) return [];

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
      const reason = errorText(err);
      log.warn({ module: "Retrieval" }, `Query embedding failed, degrading to FTS-only: ${reason}`);
      onDegradation?.({
        code: "query_embedding_failed",
        message: "Query embedding failed, using FTS-only results",
        error: reason,
      });
    }
  }

  // Keep each independent query as its own route so only repeated views within it lose votes.
  const searchStart = Date.now();
  const [ftsResult, annResult] = await Promise.allSettled([
    Promise.all(
      ftsQueries.map(async (query) => {
        signal?.throwIfAborted();
        return ftsSearchMulti([query], recallLimit, scope, concepts, ftsWorkIds, functionMask);
      }),
    ),
    sharedVectors != null && sharedVectors.length > 0
      ? annSearchRoutesWithVectors(sharedVectors, annLimit, annFilter.where)
      : Promise.resolve([]),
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
    const reason = errorText(annResult.reason);
    log.warn({ module: "Retrieval" }, `ANN search failed, degrading to FTS-only: ${reason}`);
    onDegradation?.({
      code: "vector_search_failed",
      message: "ANN search failed, using FTS-only results",
      error: reason,
    });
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

  // Metadata filters (post-hoc defense; skip re-notifying if pre-filtering already relaxed).
  if (effectiveFilters != null) {
    results = applyFiltersWithRelaxation(results, effectiveFilters, prefilterRelaxed ? undefined : onDegradation);
  }

  signal?.throwIfAborted();
  if (opts.rerank === true) results = await rerank(plan.originalQuestion.trim(), results, signal, opts.tracer);
  signal?.throwIfAborted();
  return opts.allCandidates === true ? results : results.slice(0, outputK);
}

/**
 * Pre-compute and cache query embeddings for multiple independent searches in ONE batched API call.
 * Callers (DR batch_execute, concurrent tool groups, outline inventory prefetch) invoke this before
 * fanning out `localRetrieval()` so each retrieval hits `QueryCache` without per-query HTTP round-trips.
 */
export async function prewarmQueryEmbeddings(queries: readonly string[], signal?: AbortSignal): Promise<void> {
  const unique = uniqueQueryTexts([...queries]);
  if (unique.length < 2) return;
  signal?.throwIfAborted();
  const currentSettings = getSettings();
  const compatibility = getEmbeddingCompatibility(currentSettings.embedding, currentSettings.retrieval.skipImages);
  if (!compatibility.compatible) return;
  const embeddingSnapshot = captureEmbeddingRead(currentSettings.embedding, currentSettings.retrieval.skipImages);
  if (embeddingSnapshot == null) return;
  try {
    const provider = createEmbeddingProvider(embeddingSnapshot.config);
    await provider.embedBatch(unique, "query", signal);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    signal?.throwIfAborted();
    log.warn({ module: "Retrieval" }, `Batch query embedding prewarm failed: ${errorText(err)}`);
  }
}

// --- Exported building blocks for overlapped pipeline ---

export { ftsSearch, ftsEntitySearch, annSearch, fillContent, applyFiltersWithRelaxation };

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
