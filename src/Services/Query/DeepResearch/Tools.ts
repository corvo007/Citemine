import zodToJsonSchema from "zod-to-json-schema";
import { z } from "zod";
import type { ToolSpec, ToolCall } from "@/Providers/LLMTools";
import type { ToolContext } from "./AgentLoop";
import { InternalError, BadRequestError, NotFoundError } from "@/Lib/ApiError";
import {
  searchPapersParamsSchema,
  retrieveParamsSchema,
  followCitationsParamsSchema,
  findSimilarParamsSchema,
  getPaperDetailsParamsSchema,
  addToLibraryParamsSchema,
  removePaperParamsSchema,
  researchStatusSchema,
  evaluationResultSchema,
} from "@/Types/DeepResearch";
import type { PaperMetadata, RetrieveResult, CorpusOverview } from "@/Types/Library";
import { jsonrepair } from "jsonrepair";
import {
  getPaperMetadata,
  getCorpusOverview as repoGetCorpusOverview,
  removePaperFromLibrary,
  readPaperChunks,
  getWorkS2Id,
  listLibraryPapers,
  getCachedReferences,
  cacheReferences,
} from "@/Services/Library/PaperRepository";
import { copyPaperToLibrary, searchAndIngestPapers } from "@/Services/Library/Operations";
import { ftsSearch, annSearch, fillContent } from "@/Services/Query/LocalRetrieval";
import { rrfFuse } from "@/Lib/RRF";
import { getSettings } from "@/Services/Settings";
import { getS2References, getS2Citations, getS2Recommendations } from "@/Providers/Search/SemanticScholar";

// ── Helper: Zod → JSON Schema for tool parameters ──────────

function toParams(schema: z.ZodTypeAny): Record<string, unknown> {
  return zodToJsonSchema(schema as never, { target: "openApi3" }) as Record<string, unknown>;
}

// ── Tool Definitions ────────────────────────────────────────

const TOOL_SEARCH_PAPERS: ToolSpec = {
  name: "search_papers",
  description:
    "Search academic databases and ingest papers into the research corpus. Papers are automatically downloaded, OCR'd, chunked, and embedded. Returns paper-level metadata. Use 'retrieve' afterwards to find specific evidence.",
  parameters: toParams(searchPapersParamsSchema),
};

const TOOL_FOLLOW_CITATIONS: ToolSpec = {
  name: "follow_citations",
  description:
    "Trace citation chain (backward to foundational papers, forward to follow-up work). Found papers are automatically ingested. Use 'retrieve' afterwards to search within them.",
  parameters: toParams(followCitationsParamsSchema),
};

const TOOL_FIND_SIMILAR: ToolSpec = {
  name: "find_similar_papers",
  description:
    "Find semantically similar papers via recommendation API (not citation links). Found papers are automatically ingested.",
  parameters: toParams(findSimilarParamsSchema),
};

const TOOL_RETRIEVE: ToolSpec = {
  name: "retrieve",
  description: `Search or read the research corpus. Two modes:
- Search mode (provide query): Semantic search returning chunks ranked by relevance.
- Read mode (omit query, provide paperIds): Read a paper's full content in page order.
Returns chunks with full traceability: objectId, paper metadata, quality label, page number.`,
  parameters: toParams(retrieveParamsSchema),
};

const TOOL_GET_PAPER_DETAILS: ToolSpec = {
  name: "get_paper_details",
  description:
    "Get complete metadata for a paper: full abstract, authors, journal with IF/quartile, citation count. Zero cost (local DB query).",
  parameters: toParams(getPaperDetailsParamsSchema),
};

const TOOL_GET_CORPUS_OVERVIEW: ToolSpec = {
  name: "get_corpus_overview",
  description:
    "Get statistical overview of the research corpus: total papers, full-text vs abstract-only, journal tier distribution, year distribution. Zero cost.",
  parameters: toParams(z.object({})),
};

const TOOL_ADD_TO_LIBRARY: ToolSpec = {
  name: "add_to_library",
  description:
    "Copy a paper from another library into the research library. Uses content-addressed storage (OCR cache hit = ~3s).",
  parameters: toParams(addToLibraryParamsSchema),
};

const TOOL_REMOVE_PAPER: ToolSpec = {
  name: "remove_paper",
  description:
    "Remove a low-quality or irrelevant paper from the research library. Provide a reason (logged for audit trail).",
  parameters: toParams(removePaperParamsSchema),
};

const TOOL_REPORT_STATUS: ToolSpec = {
  name: "report_status",
  description:
    "Report your research status: papers found, key paper IDs, summary, confidence level. Call when done searching. Do NOT include full evidence text.",
  parameters: toParams(researchStatusSchema),
};

const TOOL_REPORT_EVALUATION: ToolSpec = {
  name: "report_evaluation",
  description:
    "Report your evaluation: coverage per sub-question, gaps, conflicts, overall assessment. Do NOT suggest search queries — just describe what is missing.",
  parameters: toParams(evaluationResultSchema),
};

// ── Role-based Tool Sets ────────────────────────────────────

export const COORDINATOR_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_SEARCH_PAPERS,
  TOOL_ADD_TO_LIBRARY,
];

export const RESEARCH_AGENT_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE,
  TOOL_GET_PAPER_DETAILS,
  TOOL_SEARCH_PAPERS,
  TOOL_FOLLOW_CITATIONS,
  TOOL_FIND_SIMILAR,
  TOOL_REPORT_STATUS,
];

export const EVALUATOR_TOOLS: ToolSpec[] = [
  TOOL_RETRIEVE,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_REMOVE_PAPER,
  TOOL_REPORT_EVALUATION,
];

export const WRITER_TOOLS: ToolSpec[] = [TOOL_RETRIEVE, TOOL_GET_PAPER_DETAILS, TOOL_GET_CORPUS_OVERVIEW];

// ── Tool Execution ──────────────────────────────────────────

export async function executeTool(call: ToolCall, ctx: ToolContext): Promise<{ result: string; isTerminal: boolean }> {
  ctx.write("dr_agent_tool", { agentId: ctx.agentId, tool: call.name, detail: call.arguments.slice(0, 200) });

  const args: unknown = JSON.parse(jsonrepair(call.arguments));

  switch (call.name) {
    case "search_papers": {
      const params = searchPapersParamsSchema.parse(args);
      const papers = await executeSearchPapers(params, ctx);
      return { result: JSON.stringify(papers), isTerminal: false };
    }
    case "retrieve": {
      const params = retrieveParamsSchema.parse(args);
      const chunks = await executeRetrieve(params, ctx);
      return { result: JSON.stringify(chunks), isTerminal: false };
    }
    case "follow_citations": {
      const params = followCitationsParamsSchema.parse(args);
      const papers = await executeFollowCitations(params, ctx);
      return { result: JSON.stringify(papers), isTerminal: false };
    }
    case "find_similar_papers": {
      const params = findSimilarParamsSchema.parse(args);
      const papers = await executeFindSimilar(params, ctx);
      return { result: JSON.stringify(papers), isTerminal: false };
    }
    case "get_paper_details": {
      const params = getPaperDetailsParamsSchema.parse(args);
      const details = executeGetPaperDetails(params, ctx);
      return { result: JSON.stringify(details), isTerminal: false };
    }
    case "get_corpus_overview": {
      const overview = executeGetCorpusOverview(ctx);
      return { result: JSON.stringify(overview), isTerminal: false };
    }
    case "add_to_library": {
      const params = addToLibraryParamsSchema.parse(args);
      await executeAddToLibrary(params, ctx);
      return { result: `Paper ${params.sourceWorkId} copied to research library.`, isTerminal: false };
    }
    case "remove_paper": {
      const params = removePaperParamsSchema.parse(args);
      executeRemovePaper(params, ctx);
      return { result: `Paper ${params.paperId} removed: ${params.reason}`, isTerminal: false };
    }
    case "report_status":
      return { result: "Status reported.", isTerminal: true };
    case "report_evaluation":
      return { result: "Evaluation reported.", isTerminal: true };
    default:
      throw new InternalError(`Unknown tool: ${call.name}`);
  }
}

// ── Tool Implementations (TODO — filled in Step 6) ──────────

async function executeSearchPapers(
  params: z.infer<typeof searchPapersParamsSchema>,
  ctx: ToolContext,
): Promise<PaperMetadata[]> {
  const result = await searchAndIngestPapers(
    params.queries,
    ctx.libraryId,
    (detail) => ctx.write("dr_agent_tool", { agentId: ctx.agentId, tool: "search_papers", detail }),
    ctx.signal,
  );
  if (result.ingested.length === 0) return [];
  const ingestedSet = new Set(result.ingested);
  return listLibraryPapers(ctx.libraryId).filter((p) => ingestedSet.has(p.paperId));
}

async function executeRetrieve(
  params: z.infer<typeof retrieveParamsSchema>,
  ctx: ToolContext,
): Promise<RetrieveResult[]> {
  const libraryIds = ctx.allLibraryIds ?? [ctx.libraryId];
  const settings = getSettings();

  if (params.query != null && params.query.length > 0) {
    // Semantic search mode: ANN + FTS → RRF fusion
    const allResults: import("@/Types/Query").CandidateEvidence[][] = [];
    for (const libId of libraryIds) {
      const ann = await annSearch([params.query], params.topK, libId, settings.embedding, ctx.signal);
      const fts = ftsSearch([params.query], params.topK, libId);
      allResults.push(ann, fts);
    }
    const fused = rrfFuse(allResults, settings.retrieval.rrfK);
    await fillContent(fused);
    let filtered = fused.filter((c) => c.content.length > 0);

    if (params.paperIds != null && params.paperIds.length > 0) {
      const idSet = new Set(params.paperIds);
      filtered = filtered.filter((c) => idSet.has(c.workId));
    }

    // Enrich with paper metadata
    const workIds = [...new Set(filtered.map((c) => c.workId))];
    const metaMap = new Map<string, PaperMetadata>();
    for (const wid of workIds) {
      const meta = getPaperMetadata(wid, ctx.libraryId);
      if (meta != null) metaMap.set(wid, meta);
    }

    return filtered.slice(0, params.topK).map((c, i) => toRetrieveResult(c, i, metaMap.get(c.workId)));
  }

  // Full text read mode: page-ordered chunks via repository
  if (params.paperIds == null || params.paperIds.length === 0) {
    throw new BadRequestError("Either query or paperIds is required");
  }

  const rows = readPaperChunks(params.paperIds, params.topK, params.startPage, params.endPage);

  return rows.map((r, i) => ({
    objectId: r.objectId,
    chunkIndex: i,
    content: r.content,
    score: 1.0,
    paperTitle: r.workTitle ?? "Untitled",
    journal: r.workJournal ?? "Unknown",
    year: r.workYear ?? 0,
    doi: r.workDoi ?? null,
    impactFactor: null,
    quartile: null,
    chunkType: "text" as const,
    pageNumber: r.pageNum,
    fullTextAvailable: true,
  }));
}

function toRetrieveResult(
  c: import("@/Types/Query").CandidateEvidence,
  index: number,
  meta?: PaperMetadata,
): RetrieveResult {
  return {
    objectId: c.objectId,
    chunkIndex: index,
    content: c.content,
    score: c.rrfScore,
    paperTitle: meta?.title ?? "",
    journal: meta?.journal ?? "",
    year: meta?.year ?? 0,
    doi: meta?.doi ?? null,
    impactFactor: meta?.impactFactor ?? null,
    quartile: meta?.quartile ?? null,
    chunkType:
      c.objectType === "table"
        ? "table"
        : c.objectType === "chart" || c.objectType === "diagram"
          ? "figure_caption"
          : "text",
    pageNumber: c.pageNum,
    fullTextAvailable: meta?.fullTextAvailable ?? true,
  };
}

async function executeFollowCitations(
  params: z.infer<typeof followCitationsParamsSchema>,
  ctx: ToolContext,
): Promise<PaperMetadata[]> {
  // Check local cache first
  const cached = getCachedReferences(params.paperId);
  if (cached.length > 0) {
    const queries = cached.slice(0, 5).map((r) => r.citedTitle);
    await searchAndIngestPapers(queries, ctx.libraryId, undefined, ctx.signal);
    return listLibraryPapers(ctx.libraryId);
  }

  // Cache miss — call S2 API
  const s2Id = getWorkS2Id(params.paperId);
  if (s2Id == null) return [];

  const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

  const papers =
    params.direction === "references"
      ? await getS2References(s2Id, params.limit, apiKey)
      : await getS2Citations(s2Id, params.limit, apiKey);

  if (papers.length === 0) return [];

  // Cache results
  cacheReferences(
    params.paperId,
    papers.map((p, i) => ({
      refIndex: i,
      citedDoi: p.externalIds?.DOI ?? null,
      citedS2Id: p.paperId ?? null,
      citedTitle: p.title,
      citedAuthors: p.authors?.map((a) => a.name) ?? null,
      citedYear: p.year ?? null,
      citedJournal: p.journal?.name ?? null,
    })),
    "s2_api",
  );

  const queries = papers.slice(0, 5).map((p) => p.title);
  await searchAndIngestPapers(queries, ctx.libraryId, undefined, ctx.signal);

  return listLibraryPapers(ctx.libraryId);
}

async function executeFindSimilar(
  params: z.infer<typeof findSimilarParamsSchema>,
  ctx: ToolContext,
): Promise<PaperMetadata[]> {
  const s2Id = getWorkS2Id(params.paperId);
  if (s2Id == null) return [];

  const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

  const recs = await getS2Recommendations([s2Id], [], params.limit, apiKey);
  if (recs.length === 0) return [];

  const queries = recs.slice(0, 5).map((p) => p.title);
  await searchAndIngestPapers(queries, ctx.libraryId, undefined, ctx.signal);

  return listLibraryPapers(ctx.libraryId);
}

function executeGetPaperDetails(params: z.infer<typeof getPaperDetailsParamsSchema>, ctx: ToolContext): PaperMetadata {
  const meta = getPaperMetadata(params.paperId, ctx.libraryId);
  if (meta == null) throw new NotFoundError(`Paper not found: ${params.paperId}`);
  return meta;
}

function executeGetCorpusOverview(ctx: ToolContext): CorpusOverview {
  return repoGetCorpusOverview(ctx.libraryId);
}

async function executeAddToLibrary(params: z.infer<typeof addToLibraryParamsSchema>, ctx: ToolContext): Promise<void> {
  await copyPaperToLibrary(params.sourceWorkId, ctx.libraryId);
}

function executeRemovePaper(params: z.infer<typeof removePaperParamsSchema>, ctx: ToolContext): void {
  removePaperFromLibrary(params.paperId, ctx.libraryId);
  console.log(`[DR] Removed paper ${params.paperId}: ${params.reason}`);
}
