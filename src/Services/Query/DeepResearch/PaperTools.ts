/** The paper and library tools a DR agent calls: online search, ingestion, references, library search and reads. */

import type { z } from "zod";
import type { SearchLibraryPolicy, ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { InternalError, BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import { checkHealth, getHealthStatus, ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import type {
  searchOnlineParamsSchema,
  ingestPapersParamsSchema,
  getReferencesParamsSchema,
  searchLibraryParamsSchema,
  readPaperParamsSchema,
  getPaperDetailsParamsSchema,
  addToLibraryParamsSchema,
  removePaperParamsSchema,
} from "@/Types/DrTools";
import { type SearchCandidate } from "@/Types/DeepResearch";
import type { PaperMetadata, RetrieveResult, CorpusOverview, LibraryScope } from "@/Types/Library";
import {
  getPaperMetadata,
  batchGetPaperSummaries,
  removePaperFromLibrary,
  readPaperChunks,
} from "@/Services/Library/PaperRepository";
import { getCorpusOverview as repoGetCorpusOverview } from "@/Services/Library/CorpusStats";
import { addPaperToLibrary } from "@/Services/Library/Libraries";
import { searchOnly } from "@/Services/Online/CandidateSearch";
import { ingestPapers } from "@/Services/Ingestion/IngestPapers";
import { checkRequestedSources } from "@/Services/Online/SearchDispatch";
import { getPaperReferences, getPaperCitations } from "@/Services/Library/References";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { buildRetrieveResults } from "@/Services/Query/RetrievalResults";
import { getLocalSearchConfigIdentity } from "@/Services/Query/LocalSearchPolicy";
import { limitChunksPerPaper } from "@/Lib/Evidence/EvidenceIdentity";
import { chunkTypeFromObjectType } from "@/Lib/Evidence/EvidenceBlocks";
import { log } from "@/Lib/Logger";
import { dedupeQueries } from "@/Lib/Query/OnlineRankScoring";
import type { QueryFilters, QueryPlan } from "@/Types/Query";
import { computeTitleFingerprint, normalizeMetadataString } from "@/Lib/Paper/WorkIdentity";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";
import { discourseModel } from "@/Providers/Discourse/DiscourseModel";

// ── Candidate Formatting ────────────────────────────────────

/** Format SearchCandidate[] for agent consumption — includes quality signals for decision-making. */
export function formatCandidateList(candidates: SearchCandidate[], notes?: Map<string, string[]>): string {
  const lines = candidates.map((c) => {
    const flags: string[] = [];
    if (c.isRetracted) flags.push("⚠RETRACTED");
    if (c.paperType != null && c.paperType !== "article") flags.push(c.paperType);
    if (c.isOpenAccess) flags.push("OA");
    flags.push(...(notes?.get(c.candidateId) ?? []));
    const flagStr = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
    const line = `[${c.candidateId}] ${c.title} | ${c.journal ?? "?"} ${c.quartile ?? ""} | ${c.year ?? "?"} | ${c.citationCount ?? 0} cit | DOI:${c.doi ?? "n/a"}${flagStr}`;
    if (c.abstract != null && c.abstract.length > 0) return `${line}\n  ${c.abstract}`;
    return line;
  });
  return (
    lines.join("\n") +
    `\n\n${candidates.length} candidates. Use ingest_papers with candidateIds to add papers to library.`
  );
}

// ── Tool Implementations ────────────────────────────────────

/** Max candidates returned to agent per search_online call */
const DR_MAX_SEARCH_RESULTS = 40;

/** search_library page size when neither the call nor the role's policy sets one. */
const DEFAULT_SEARCH_LIBRARY_TOP_K = 5;
/**
 * Every role's open search spreads its page across papers (11-07): a page the agent asked for, at most
 * two chunks from any one paper, recalled deeper so the page still fills. The writer sets a wider one.
 */
const DEFAULT_SEARCH_LIBRARY_POLICY: SearchLibraryPolicy = { minTopK: 1, maxChunksPerPaper: 2 };
/** Under a per-paper policy, recall this many times the page before spreading it across papers. */
const POLICY_RECALL_MULTIPLIER = 4;

function canonicalFiltersKey(filters: QueryFilters): Array<[string, unknown]> {
  return Object.entries(filters)
    .filter(([, value]) => value !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value]);
}

export async function executeSearchOnline(
  params: z.infer<typeof searchOnlineParamsSchema>,
  ctx: ToolContext,
): Promise<{ candidates: SearchCandidate[]; diagnostics: string[] }> {
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");
  checkRequestedSources(params.sources);

  // Query-level cache: avoid redundant external API calls for identical queries
  const mergedFilters = { ...params.filters, ...ctx.userFilters };
  const effectiveMaxResults = params.maxResultsPerQuery ?? DR_MAX_SEARCH_RESULTS;
  const queryHash = JSON.stringify([
    params.queries.map((q) => q.trim().toLowerCase()).sort(),
    params.sources == null ? null : [...new Set(params.sources)].sort(),
    canonicalFiltersKey(mergedFilters),
    effectiveMaxResults,
  ]);
  const cached = ctx.candidateCache.getCachedQuery(queryHash);
  if (cached != null) {
    log.debug({ module: "DR" }, `search_online cache hit for "${queryHash.slice(0, 80)}"`);
    return { candidates: cached, diagnostics: [] };
  }

  // The agent's queries are independent search angles: each is searched, and each is scored by
  // the reranker on its own with a paper keeping its best score.
  const queries = dedupeQueries(params.queries);
  const plan: QueryPlan = {
    originalQuestion: params.queries[0] ?? "",
    cleanedQuestion: queries[0] ?? "",
    rewrites: queries,
    keyphrases: queries,
    keywords: [],
    queryIntent: "survey",
  };
  const degradations: string[] = [];
  let providerFailed = false;
  const { ranked: papers } = await searchOnly(plan, {
    progress: ctx.progress,
    signal: ctx.signal,
    maxResults: effectiveMaxResults,
    rerankQueries: queries,
    sources: params.sources,
    filters: Object.keys(mergedFilters).length > 0 ? mergedFilters : undefined,
    coCitationPath: false,
    tracer: ctx.tracer,
    onDegradation: (notice) => degradations.push(notice.message),
    onProviderResult: (provider, outcome) => {
      if ("error" in outcome) providerFailed = true;
      ctx.domainEvidenceStore.activity.recordPaperSearch(provider, outcome);
    },
  });
  const candidates = ctx.candidateCache.addCandidates(papers);
  // Failed or incomplete searches must remain retryable after the provider recovers.
  // Do not cache away diagnostics (including deadline or filter relaxation notices).
  if (!providerFailed && degradations.length === 0) ctx.candidateCache.setCachedQuery(queryHash, candidates);
  return { candidates, diagnostics: degradations };
}

/**
 * An embedding failure ends the run only when the service is down (auth failure recorded by the
 * health tracker). A batch that timed out after its retries is a failure of that call's papers: they
 * were removed by the pipeline and can be ingested again. Three researchers died on one such timeout
 * in the 10-24 BNCT E2E and took the whole round with them.
 */
export function throwIfEmbeddingDown(embedFailed: boolean | undefined): void {
  const embeddingDown = embedFailed === true ? getHealthStatus("embedding") : null;
  if (embeddingDown != null) throw new ServiceDownError("embedding", embeddingDown);
}

export async function executeIngestPapers(
  params: z.infer<typeof ingestPapersParamsSchema>,
  ctx: ToolContext,
  /** The call this ingest runs for: its progress lines name it. */
  callId: string,
): Promise<string> {
  checkHealth("embedding");
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");
  const papers = ctx.candidateCache.getCandidates(params.candidateIds);
  const candidateIdMap = new Map<string, string>();
  for (const cid of params.candidateIds) {
    const p = ctx.candidateCache.getCandidate(cid);
    // TODO: doi??title key collides when two no-DOI papers share the same title (low freq, max 3 per call)
    if (p != null) candidateIdMap.set(p.doi ?? p.title, cid);
  }
  if (papers.length === 0) {
    return (
      `No valid candidates found for IDs: ${params.candidateIds.slice(0, 3).join(", ")}${params.candidateIds.length > 3 ? "..." : ""}. ` +
      `Candidate IDs come from search_online/get_references results (e.g. "cand-abc123"), NOT from paperId or objectId. ` +
      `They expire after the search that produced them — re-run search_online if needed.`
    );
  }
  const home = homeLibrary(ctx);
  const result = await ingestPapers(
    papers,
    home,
    // Progress goes in `progress`, never `detail`: `detail` is a tool call's JSON arguments.
    (line) =>
      (ctx.emitDrEvent ?? ctx.write)("dr_agent_tool", {
        agentId: ctx.agentId,
        tool: "ingest_papers",
        callId,
        progress: line,
      }),
    ctx.signal,
    ctx.tracer,
  );
  throwIfEmbeddingDown(result.embedFailed);
  for (const paperId of result.ingested) ctx.ingestedPaperIds?.add(paperId);
  invalidateSearchLibraryCache(ctx.searchLibraryCache, [...result.ingested, ...result.skipped]);
  // This call's papers only, not the whole run library (ingest tags both lists into it).
  const metadata = batchGetPaperSummaries([...result.ingested, ...result.skipped]);
  const ingestedPapers = [...metadata.values()].filter((p) => result.ingested.includes(p.paperId));
  const summary = ingestedPapers
    .map((p) => {
      const ftTag = p.fullTextAvailable ? "full-text" : "abstract-only";
      return `${p.paperId}: "${p.title}" (${p.journal ?? "?"}, ${p.year ?? "?"}) [${ftTag}]`;
    })
    .join("\n");
  const ftCount = ingestedPapers.filter((p) => p.fullTextAvailable).length;
  const parts: string[] = [
    `Ingested ${result.ingested.length}/${papers.length} papers (${ftCount} full-text, ${ingestedPapers.length - ftCount} abstract-only):`,
    summary,
  ];
  if (result.skipped.length > 0) {
    parts.push(
      `\nAlready in the corpus: ${result.skipped.length} paper(s), reused without re-ingestion:`,
      ...result.skipped.map((id) => {
        const paper = metadata.get(id);
        return `  paperId: ${id}${paper != null ? `: "${paper.title}"` : ""}`;
      }),
      "These papers are available to search_library and read_paper; no retry is needed for them.",
    );
  }
  if (result.abstractOnly.length > 0) {
    parts.push(
      `\nNo full text for ${result.abstractOnly.length} paper(s): metadata and abstract kept, no body indexed, so search_library does not return them:`,
      ...result.abstractOnly.map((p) => {
        const cid = candidateIdMap.get(p.doi ?? p.title);
        return `  [${cid ?? "?"}] "${p.title}" — ${p.reason}`;
      }),
    );
  }
  if (result.failed.length > 0) {
    parts.push(
      `\nFailed to acquire ${result.failed.length} paper(s):`,
      ...result.failed.map((f) => {
        const cid = candidateIdMap.get(f.doi ?? f.title);
        return `  [${cid ?? "?"}] "${f.title}" — ${f.reason}`;
      }),
    );
  }
  if (result.embedFailed === true) {
    parts.push(
      `\nEmbedding failed for this call after retries: ${result.embedError ?? "unknown error"}. Papers acquired in this call whose vectors failed were removed and are not listed above. Re-run ingest_papers with their candidateIds after your next step, or continue without them.`,
    );
  }
  parts.push("\nUse search_library to find evidence within ingested papers.");
  return parts.join("\n");
}

/**
 * Reference lists come back ranked by how many of this run's ingested papers cite each entry, and
 * entries the library already holds are marked with their paperId so the agent reads them instead
 * of ingesting them again. The ranking is the co-citation signal the reference-expansion step uses
 * (docs/research/2026-10-24-dr-citation-breadth-review.md §6 C).
 */
export async function executeGetReferences(
  params: z.infer<typeof getReferencesParamsSchema>,
  ctx: ToolContext,
): Promise<{ candidates: SearchCandidate[]; notes: Map<string, string[]> }> {
  const cache = ctx.candidateCache;
  if (cache == null) throw new InternalError("CandidateCache not initialized");

  const fetched =
    params.direction === "references"
      ? await getPaperReferences(params.paperId, params.limit, ctx.signal)
      : await getPaperCitations(params.paperId, params.limit, ctx.signal);
  if (params.direction === "references") cache.recordReferences(params.paperId, fetched);
  const papers = [...fetched].sort((a, b) => cache.referenceSourceCount(b) - cache.referenceSourceCount(a));

  const candidates = cache.addCandidates(papers);
  const notes = new Map<string, string[]>();
  papers.forEach((paper, index) => {
    const candidate = candidates[index];
    if (candidate == null) throw new Error("Candidate list and paper list diverged");
    const flags: string[] = [];
    const sources = cache.referenceSourceCount(paper);
    if (sources > 1) flags.push(`cited by ${sources} ingested papers this run`);
    const existing = findExistingWork(paper.doi ?? null, computeTitleFingerprint(paper.title, paper.authors), {
      includeAbstractOnly: true,
    });
    if (existing != null) flags.push(`IN LIBRARY as ${existing.id}`);
    if (flags.length > 0) notes.set(candidate.candidateId, flags);
  });
  return { candidates, notes };
}

export async function executeSearchLibrary(
  params: z.infer<typeof searchLibraryParamsSchema>,
  ctx: ToolContext,
): Promise<RetrieveResult[]> {
  ctx.signal?.throwIfAborted();
  checkHealth("embedding");
  const configIdentity = getLocalSearchConfigIdentity();
  const mergedFilters = { ...params.filters, ...ctx.userFilters };
  const hasFilters = Object.keys(mergedFilters).length > 0;
  const sentenceFunctions =
    params.sentenceFunctions != null && params.sentenceFunctions.length > 0
      ? [...new Set(params.sentenceFunctions)].sort()
      : undefined;
  if (sentenceFunctions != null && discourseModel() == null) {
    throw new BadRequestError(
      "Passages cannot be narrowed by sentence function here: no discourse model is installed, so no sentence is labelled. Search without sentenceFunctions.",
    );
  }
  // Models frequently pass `paperIds: []` to mean "unrestricted". Normalize here at the tool
  // boundary (LocalRetrieval intentionally keeps `paperIds: [] -> []` for empty explicit scopes).
  const paperIds = params.paperIds != null && params.paperIds.length === 0 ? undefined : params.paperIds;
  if (params.paperIds != null && params.paperIds.length === 0) {
    log.debug(
      { module: "DR" },
      `${ctx.agentId} search_library passed empty paperIds []; treating as unrestricted scope`,
    );
  }
  // A policy spreads the page across papers. It applies only to open searches; a call that names
  // paperIds wants those papers' chunks.
  const policy = paperIds == null ? (ctx.searchLibraryPolicy ?? DEFAULT_SEARCH_LIBRARY_POLICY) : undefined;
  // Named papers are searched wherever they are stored, as read_paper reads them: a paper the user
  // cited with @ may sit outside the run's libraries. The scope limits open searches.
  const scope: LibraryScope = paperIds == null ? searchedLibraries(ctx) : "all";
  const cacheKey = JSON.stringify([
    configIdentity,
    params.query.trim(),
    paperIds === undefined ? null : [...paperIds].sort(),
    params.topK ?? null,
    policy ?? null,
    scopeKey(scope),
    hasFilters ? mergedFilters : null,
    sentenceFunctions ?? null,
  ]);
  const cached = ctx.searchLibraryCache.get(cacheKey);
  if (cached != null) {
    log.debug({ module: "DR" }, `search_library cache hit for "${params.query.slice(0, 60)}"`);
    return cached;
  }

  const plan: QueryPlan = {
    originalQuestion: params.query,
    cleanedQuestion: params.query,
    rewrites: [params.query],
    keyphrases: [params.query],
    keywords: [],
    queryIntent: "factual",
  };
  // With a policy the fused list is recalled deeper, then a few chunks per paper fill the page.
  const topK = Math.max(params.topK ?? DEFAULT_SEARCH_LIBRARY_TOP_K, policy?.minTopK ?? 0);
  // Fused order, no rerank: replaying DR queries, the reranker pushed primary sources below
  // review paraphrases (docs/research/2026-10-21-post-july-commit-review.md §1.4).
  const candidates = await localRetrieval(plan, {
    scope,
    signal: ctx.signal,
    paperIds,
    topK: policy == null ? topK : topK * POLICY_RECALL_MULTIPLIER,
    filters: hasFilters ? mergedFilters : undefined,
    sentenceFunctions,
    tracer: ctx.tracer,
    onDegradation: (notice) => ctx.progress.stage("degradation", "progress", notice),
  });

  const fused = buildRetrieveResults(candidates, ctx.signal, sentenceFunctions != null);
  const results = policy == null ? fused : limitChunksPerPaper(fused, policy.maxChunksPerPaper, topK);
  ctx.signal?.throwIfAborted();
  if (getLocalSearchConfigIdentity() === configIdentity) ctx.searchLibraryCache.set(cacheKey, results);
  return results;
}

export function executeReadPaper(params: z.infer<typeof readPaperParamsSchema>, ctx: ToolContext): RetrieveResult[] {
  const rows = readPaperChunks(params.paperIds, params.topK, params.startChunk, params.endChunk);

  const workIds = [...new Set(rows.map((r) => r.workId).filter((id): id is string => id != null))];
  const metaMap = batchGetPaperSummaries(workIds);

  return rows.map((r) => {
    const meta = r.workId != null ? metaMap.get(r.workId) : undefined;
    const existing = ctx.evidenceRegistry?.get(r.objectId);
    const score = existing?.kind === "paper_chunk" ? existing.result.score : 0;
    return {
      objectId: r.objectId,
      paperId: r.workId ?? "",
      chunkIndex: r.chunkIndex,
      content: r.content,
      score,
      paperTitle: meta?.title ?? r.workTitle ?? "Untitled",
      authors: meta?.authors ?? [],
      journal: meta?.journal ?? normalizeMetadataString(r.workJournal) ?? "",
      year: meta?.year ?? r.workYear ?? 0,
      doi: meta?.doi ?? r.workDoi ?? null,
      pmid: meta?.pmid ?? null,
      impactFactor: meta?.impactFactor ?? null,
      quartile: meta?.quartile ?? null,
      chunkType: chunkTypeFromObjectType(r.objectType),
      pageNumber: r.pageNum,
      fullTextAvailable: meta?.fullTextAvailable ?? true,
      fulltextSource: meta?.fulltextSource ?? r.fulltextSource ?? null,
    };
  });
}

export function executeGetPaperDetails(
  params: z.infer<typeof getPaperDetailsParamsSchema>,
  ctx: ToolContext,
): PaperMetadata {
  // A paper is one row whichever libraries tag it: one lookup across the run's library and every library
  // it searches (search_library returns cross-library results), not one per library.
  const scope = searchedLibraries(ctx);
  const libraryIds = scope === "all" ? null : [...new Set([ctx.libraryId, ...scope])].filter((id) => id != null);
  const meta = getPaperMetadata(params.paperId, libraryIds);
  if (meta != null) return meta;
  throw new NotFoundError(
    `Paper not found: ${params.paperId}. Hint: this tool requires a paperId (from search_library results or ingest_papers output), NOT an objectId (ctx-xxx). Check the "paperId:" field in search_library results.`,
  );
}

/** Where a run writes papers (ingest, tags): a DR run's collection. A follow-up over every library has none. */
function homeLibrary(ctx: ToolContext): string {
  if (ctx.libraryId == null) throw new Error("This run has no library of its own to add papers to");
  return ctx.libraryId;
}

/** The libraries a search reads: the run's scope, else its own library. */
export function searchedLibraries(ctx: ToolContext): LibraryScope {
  return ctx.searchScope ?? (ctx.libraryId != null ? [ctx.libraryId] : []);
}

/** A scope as a cache key: the named libraries in a stable order. */
function scopeKey(scope: LibraryScope): string | string[] {
  return scope === "all" ? scope : [...scope].sort();
}

export function executeGetCorpusOverview(ctx: ToolContext): CorpusOverview {
  return repoGetCorpusOverview(homeLibrary(ctx));
}

export function executeAddToLibrary(params: z.infer<typeof addToLibraryParamsSchema>, ctx: ToolContext): void {
  addPaperToLibrary(params.sourceWorkId, homeLibrary(ctx));
  invalidateSearchLibraryCache(ctx.searchLibraryCache, [params.sourceWorkId]);
}

export function executeRemovePaper(params: z.infer<typeof removePaperParamsSchema>, ctx: ToolContext): void {
  removePaperFromLibrary(params.paperId, homeLibrary(ctx));
  invalidateSearchLibraryCache(ctx.searchLibraryCache, [params.paperId]);
  log.info({ module: "DR" }, `Removed paper ${params.paperId}: ${params.reason}`);
}

/**
 * Surgically invalidate `searchLibraryCache` after library mutations.
 * Open searches (`paperIds == null`) are always cleared so new/removed works affect ranking;
 * targeted `paperIds`-scoped searches (which always read across `"all"` libraries) are kept unless
 * one of their target papers was affected.
 */
export function invalidateSearchLibraryCache(
  cache: Map<string, RetrieveResult[]>,
  affectedPaperIds: readonly string[],
): void {
  if (cache.size === 0 || affectedPaperIds.length === 0) return;
  const affected = new Set(affectedPaperIds);
  for (const key of [...cache.keys()]) {
    try {
      const tuple: unknown = JSON.parse(key);
      if (!Array.isArray(tuple)) {
        cache.delete(key);
        continue;
      }
      const paperIds: unknown = tuple[2];
      if (!Array.isArray(paperIds) || paperIds.some((id) => typeof id === "string" && affected.has(id))) {
        cache.delete(key);
      }
    } catch {
      cache.delete(key);
    }
  }
}
