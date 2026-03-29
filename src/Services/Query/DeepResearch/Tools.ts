import { z } from "zod";
import type { ToolSpec, ToolCall } from "@/Providers/LLMTools";
import type { ToolContext } from "./AgentLoop";
import { InternalError, BadRequestError, NotFoundError } from "@/Lib/ApiError";
import {
  searchOnlineParamsSchema,
  ingestPapersParamsSchema,
  getReferencesParamsSchema,
  findSimilarParamsSchema,
  searchLibraryParamsSchema,
  readPaperParamsSchema,
  getPaperDetailsParamsSchema,
  addToLibraryParamsSchema,
  removePaperParamsSchema,
  researchStatusSchema,
  evaluationResultSchema,
  askUserParamsSchema,
  batchExecuteParamsSchema,
  type SearchCandidate,
  type BatchResultItem,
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
import { copyPaperToLibrary, searchOnly, ingestPapers } from "@/Services/Library/Operations";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { getSettings } from "@/Services/Settings";
import { getS2References, getS2Citations, getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { normalizeS2Paper } from "@/Providers/Search/SemanticScholar";
import type { NormalizedPaper } from "@/Types/Retrieval";

// ── Helper: Zod v4 → JSON Schema for tool parameters ──────────

function toParams(schema: z.ZodTypeAny): Record<string, unknown> {
  const jsonSchema = schema.toJSONSchema() as Record<string, unknown>;
  return sanitizeForGemini(jsonSchema);
}

/** Strip JSON Schema keywords that Gemini's OpenAPI 3.0 subset doesn't support */
function sanitizeForGemini(obj: Record<string, unknown>): Record<string, unknown> {
  const UNSUPPORTED = new Set([
    "$schema",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "propertyNames",
    "additionalProperties",
  ]);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (UNSUPPORTED.has(key)) {
      // Convert exclusiveMinimum to minimum (close enough for tool calling)
      if (key === "exclusiveMinimum" && typeof value === "number") {
        result["minimum"] = value + 1;
      }
      continue;
    }
    if (value != null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = sanitizeForGemini(value as Record<string, unknown>);
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) =>
        item != null && typeof item === "object" && !Array.isArray(item)
          ? sanitizeForGemini(item as Record<string, unknown>)
          : item,
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

// ── Tool Definitions ────────────────────────────────────────

const TOOL_SEARCH_ONLINE: ToolSpec = {
  name: "search_online",
  description:
    "Search academic databases and return candidate papers ranked by relevance + quality. Papers are NOT ingested — review candidates and use ingest_papers to selectively add the most relevant ones. Use optional filters to narrow results (e.g. minYear: 2022 for recent papers only).",
  parameters: toParams(searchOnlineParamsSchema),
};

const TOOL_INGEST_PAPERS: ToolSpec = {
  name: "ingest_papers",
  description:
    "Download, OCR, chunk, and embed selected candidate papers into the research library. Pass candidateIds from search_online / get_references / find_similar results. Use 'search_library' afterwards to find specific evidence within ingested papers.",
  parameters: toParams(ingestPapersParamsSchema),
};

const TOOL_GET_REFERENCES: ToolSpec = {
  name: "get_references",
  description:
    "Get the reference list (backward citations) or citing papers (forward citations) of a paper. Returns candidate metadata — use ingest_papers to selectively add relevant ones.",
  parameters: toParams(getReferencesParamsSchema),
};

const TOOL_FIND_SIMILAR: ToolSpec = {
  name: "find_similar",
  description:
    "Find semantically similar papers via recommendation API (not citation links). Returns candidate metadata — use ingest_papers to selectively add relevant ones.",
  parameters: toParams(findSimilarParamsSchema),
};

const TOOL_SEARCH_LIBRARY: ToolSpec = {
  name: "search_library",
  description:
    "Semantic search within the research library. Returns evidence chunks ranked by relevance. Each result includes paperId (use this for get_paper_details, read_paper, get_references) and objectId (unique chunk ID for citations in reports).",
  parameters: toParams(searchLibraryParamsSchema),
};

const TOOL_READ_PAPER: ToolSpec = {
  name: "read_paper",
  description:
    "Read a paper's full content in page order. Returns chunks sequentially for deep reading. Use startPage/endPage to read specific sections.",
  parameters: toParams(readPaperParamsSchema),
};

const TOOL_GET_PAPER_DETAILS: ToolSpec = {
  name: "get_paper_details",
  description:
    "Get complete metadata for a paper by its paperId (NOT objectId). Returns full abstract, authors, journal with IF/quartile, citation count. Zero cost (local DB query). The paperId comes from search_library results, ingest_papers output, or get_corpus_overview.",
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
    "Submit your structured evaluation. ALL fields are required: sufficient (boolean: is evidence adequate?), coverage (object mapping sub-question → 'adequate'|'insufficient'|'missing'), gaps (array of {subQuestion, reason}), conflicts (array of {claim, supportingEvidence, contradictingEvidence}), overallAssessment (string summary). Do NOT use 'assessment' — the field name is 'overallAssessment'.",
  parameters: toParams(evaluationResultSchema),
};

const TOOL_ASK_USER: ToolSpec = {
  name: "ask_user",
  description:
    "Ask the user a clarifying question during research. Use ONLY for critical ambiguities (scope, terminology, priorities). Provide 2-4 concrete options. The user may take up to 5 minutes to respond.",
  parameters: toParams(askUserParamsSchema),
};

const TOOL_BATCH_EXECUTE: ToolSpec = {
  name: "batch_execute",
  description:
    "Execute multiple independent tool calls in parallel. Each call runs independently — no data passing between calls. Use for fan-out scenarios like searching multiple queries or reading multiple papers simultaneously.",
  parameters: toParams(batchExecuteParamsSchema),
};

// ── Role-based Tool Sets ────────────────────────────────────

export const COORDINATOR_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_ONLINE,
  TOOL_SEARCH_LIBRARY,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_ADD_TO_LIBRARY,
  TOOL_ASK_USER,
  TOOL_BATCH_EXECUTE,
];

export const RESEARCH_AGENT_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_SEARCH_ONLINE,
  TOOL_INGEST_PAPERS,
  TOOL_GET_REFERENCES,
  TOOL_FIND_SIMILAR,
  TOOL_ASK_USER,
  TOOL_BATCH_EXECUTE,
  TOOL_REPORT_STATUS,
];

export const EVALUATOR_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_REMOVE_PAPER,
  TOOL_ASK_USER,
  TOOL_BATCH_EXECUTE,
  TOOL_REPORT_EVALUATION,
];

export const WRITER_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_ASK_USER,
  TOOL_BATCH_EXECUTE,
];

// ── Tool Execution ──────────────────────────────────────────

export async function executeTool(call: ToolCall, ctx: ToolContext): Promise<{ result: string; isTerminal: boolean }> {
  // Enforce role-based tool access — reject tools not in this role's tool set
  if (ctx.allowedTools != null && !ctx.allowedTools.has(call.name)) {
    console.warn(`[executeTool] ${ctx.agentId} tried to call "${call.name}" which is not in its tool set`);
    return {
      result: `ERROR: Tool "${call.name}" is not available to you. Your available tools are: ${[...ctx.allowedTools].join(", ")}. Use only these tools.`,
      isTerminal: false,
    };
  }

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_tool", { agentId: ctx.agentId, tool: call.name, detail: call.arguments.slice(0, 200) });

  const args: unknown = sanitizeLlmArgs(JSON.parse(jsonrepair(call.arguments)));

  switch (call.name) {
    case "search_online": {
      const params = searchOnlineParamsSchema.parse(args);
      const candidates = await executeSearchOnline(params, ctx);
      return { result: JSON.stringify(candidates), isTerminal: false };
    }
    case "ingest_papers": {
      const params = ingestPapersParamsSchema.parse(args);
      const result = await executeIngestPapers(params, ctx);
      return { result, isTerminal: false };
    }
    case "get_references": {
      const params = getReferencesParamsSchema.parse(args);
      const candidates = await executeGetReferences(params, ctx);
      return { result: JSON.stringify(candidates), isTerminal: false };
    }
    case "find_similar": {
      const params = findSimilarParamsSchema.parse(args);
      const candidates = await executeFindSimilar(params, ctx);
      return { result: JSON.stringify(candidates), isTerminal: false };
    }
    case "search_library": {
      const params = searchLibraryParamsSchema.parse(args);
      const chunks = await executeSearchLibrary(params, ctx);
      return { result: formatEvidenceBlocks(chunks), isTerminal: false };
    }
    case "read_paper": {
      const params = readPaperParamsSchema.parse(args);
      const chunks = executeReadPaper(params, ctx);
      return { result: JSON.stringify(chunks), isTerminal: false };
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
    case "ask_user": {
      const params = askUserParamsSchema.parse(args);
      const response = await executeAskUser(params, ctx);
      return { result: JSON.stringify(response), isTerminal: false };
    }
    case "batch_execute": {
      const params = batchExecuteParamsSchema.parse(args);
      const results = await executeBatchExecute(params, ctx);
      return { result: JSON.stringify(results), isTerminal: false };
    }
    case "report_status":
      return { result: "Status reported.", isTerminal: true };
    case "report_evaluation":
      return { result: "Evaluation reported.", isTerminal: true };
    default:
      throw new InternalError(`Unknown tool: ${call.name}`);
  }
}

// ── Tool Implementations ────────────────────────────────────

/** Max candidates returned to agent per search_online call */
const DR_MAX_SEARCH_RESULTS = 30;

async function executeSearchOnline(
  params: z.infer<typeof searchOnlineParamsSchema>,
  ctx: ToolContext,
): Promise<SearchCandidate[]> {
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");

  // Query-level cache: avoid redundant external API calls for identical queries
  const queryHash = params.queries
    .map((q) => q.trim().toLowerCase())
    .sort()
    .join("|");
  const cached = ctx.candidateCache.getCachedQuery(queryHash);
  if (cached != null) {
    console.log(`[DR] search_online cache hit for "${queryHash.slice(0, 80)}"`);
    return cached;
  }

  const plan: import("@/Types/Query").QueryPlan = {
    originalQuestion: params.queries[0] ?? "",
    cleanedQuestion: params.queries[0] ?? "",
    rewrites: params.queries,
    keyphrases: params.queries,
    keywords: [],
    queryIntent: "survey",
  };
  // Merge agent-specified filters with user-specified filters (user takes precedence)
  const mergedFilters = { ...params.filters, ...ctx.userFilters };
  const papers = await searchOnly(plan, {
    progress: ctx.progress,
    signal: ctx.signal,
    maxResults: DR_MAX_SEARCH_RESULTS,
    filters: Object.keys(mergedFilters).length > 0 ? mergedFilters : undefined,
    s2Recommendations: true,
  });
  const candidates = ctx.candidateCache.addCandidates(papers);
  ctx.candidateCache.setCachedQuery(queryHash, candidates);
  return candidates;
}

async function executeIngestPapers(
  params: z.infer<typeof ingestPapersParamsSchema>,
  ctx: ToolContext,
): Promise<string> {
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");
  const papers = ctx.candidateCache.getCandidates(params.candidateIds);
  if (papers.length === 0) return "No valid candidates found for the given IDs.";
  const result = await ingestPapers(
    papers,
    ctx.libraryId,
    (detail) =>
      (ctx.emitDrEvent ?? ctx.write)("dr_agent_tool", { agentId: ctx.agentId, tool: "ingest_papers", detail }),
    ctx.signal,
  );
  const ingestedPapers = listLibraryPapers(ctx.libraryId).filter((p) => result.ingested.includes(p.paperId));
  return `Ingested ${result.ingested.length}/${papers.length} papers. ${JSON.stringify(ingestedPapers)}`;
}

async function executeGetReferences(
  params: z.infer<typeof getReferencesParamsSchema>,
  ctx: ToolContext,
): Promise<SearchCandidate[]> {
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");

  // Check local cache first (only for "references" — cache doesn't distinguish direction)
  if (params.direction === "references") {
    const cached = getCachedReferences(params.paperId);
    if (cached.length > 0) {
      // Convert cached references to NormalizedPaper-like objects for candidate cache
      const papers: NormalizedPaper[] = cached.slice(0, params.limit).map((r) => ({
        doi: r.citedDoi,
        title: r.citedTitle,
        authors: r.citedAuthors ?? [],
        year: r.citedYear,
        citationCount: null,
        isRetracted: false,
        pdfUrl: null,
        landingPageUrl: r.citedDoi != null ? `https://doi.org/${r.citedDoi}` : null,
        publisherDomain: null,
        journal: r.citedJournal,
        abstract: null,
        s2Id: r.citedS2Id ?? undefined,
      }));
      return ctx.candidateCache.addCandidates(papers);
    }
  }

  // Cache miss — call S2 API
  const s2Id = getWorkS2Id(params.paperId);
  if (s2Id == null) return [];

  const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

  const s2Papers =
    params.direction === "references"
      ? await getS2References(s2Id, params.limit, apiKey)
      : await getS2Citations(s2Id, params.limit, apiKey);

  if (s2Papers.length === 0) return [];

  // Cache results
  cacheReferences(
    params.paperId,
    s2Papers.map((p, i) => ({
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

  // Normalize and add to candidate cache
  const normalized = s2Papers.map((p) => normalizeS2Paper(p));
  return ctx.candidateCache.addCandidates(normalized);
}

async function executeFindSimilar(
  params: z.infer<typeof findSimilarParamsSchema>,
  ctx: ToolContext,
): Promise<SearchCandidate[]> {
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");

  const s2Id = getWorkS2Id(params.paperId);
  if (s2Id == null) return [];

  const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

  const recs = await getS2Recommendations([s2Id], [], params.limit, apiKey);
  if (recs.length === 0) return [];

  const normalized = recs.map((p) => normalizeS2Paper(p));
  return ctx.candidateCache.addCandidates(normalized);
}

async function executeSearchLibrary(
  params: z.infer<typeof searchLibraryParamsSchema>,
  ctx: ToolContext,
): Promise<RetrieveResult[]> {
  const plan: import("@/Types/Query").QueryPlan = {
    originalQuestion: params.query,
    cleanedQuestion: params.query,
    rewrites: [params.query],
    keyphrases: [params.query],
    keywords: [],
    queryIntent: "factual",
  };
  const candidates = await localRetrieval(plan, {
    libraryIds: ctx.allLibraryIds ?? [ctx.libraryId],
    signal: ctx.signal,
    paperIds: params.paperIds,
    topK: params.topK,
  });

  const workIds = [...new Set(candidates.map((c) => c.workId))];
  const metaMap = new Map<string, PaperMetadata>();
  for (const wid of workIds) {
    const meta = getPaperMetadata(wid, ctx.libraryId);
    if (meta != null) metaMap.set(wid, meta);
  }

  return candidates.map((c, i) => toRetrieveResult(c, i, metaMap.get(c.workId)));
}

function executeReadPaper(params: z.infer<typeof readPaperParamsSchema>, _ctx: ToolContext): RetrieveResult[] {
  const rows = readPaperChunks(params.paperIds, params.topK, params.startPage, params.endPage);

  return rows.map((r, i) => ({
    objectId: r.objectId,
    paperId: r.workId ?? "",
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
    paperId: c.workId,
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

function executeGetPaperDetails(params: z.infer<typeof getPaperDetailsParamsSchema>, ctx: ToolContext): PaperMetadata {
  // Search DR library first, then all available libraries (search_library returns cross-library results)
  const libraryIds = [ctx.libraryId, ...(ctx.allLibraryIds ?? []).filter((id) => id !== ctx.libraryId)];
  for (const libId of libraryIds) {
    const meta = getPaperMetadata(params.paperId, libId);
    if (meta != null) return meta;
  }
  throw new NotFoundError(
    `Paper not found: ${params.paperId}. Hint: this tool requires a paperId (from search_library results or ingest_papers output), NOT an objectId (ctx-xxx). Check the "paperId:" field in search_library results.`,
  );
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

async function executeAskUser(
  params: z.infer<typeof askUserParamsSchema>,
  ctx: ToolContext,
): Promise<import("@/Types/DeepResearch").AskUserResponse> {
  if (ctx.userInteraction == null) throw new InternalError("UserInteraction not initialized");
  const interactionId = ctx.userInteraction.nextId(ctx.agentId);
  (ctx.emitDrEvent ?? ctx.write)("dr_ask_user", {
    interactionId,
    agentId: ctx.agentId,
    header: params.header,
    question: params.question,
    options: params.options,
    multiSelect: params.multiSelect,
  });
  return ctx.userInteraction.waitForResponse(interactionId, ctx.signal);
}

async function executeBatchExecute(
  params: z.infer<typeof batchExecuteParamsSchema>,
  ctx: ToolContext,
): Promise<BatchResultItem[]> {
  const FORBIDDEN = new Set(["batch_execute", "report_status", "report_evaluation"]);
  for (const call of params.calls) {
    if (FORBIDDEN.has(call.tool)) throw new BadRequestError(`Cannot nest ${call.tool} inside batch_execute`);
    // Enforce role-based tool access: batch_execute cannot bypass role restrictions
    if (ctx.allowedTools != null && !ctx.allowedTools.has(call.tool)) {
      throw new BadRequestError(
        `Tool "${call.tool}" is not available to this role. Available: ${[...ctx.allowedTools].join(", ")}`,
      );
    }
  }

  const results = await Promise.allSettled(
    params.calls.map(async (call) => {
      const toolCall: ToolCall = {
        id: `batch-${call.tool}-${Math.random().toString(36).slice(2, 8)}`,
        name: call.tool,
        arguments: JSON.stringify(call.arguments),
      };
      const outcome = await executeTool(toolCall, ctx);
      return { tool: call.tool, result: outcome.result };
    }),
  );

  // Propagate AbortError immediately — cancellation must not be swallowed
  for (const r of results) {
    if (r.status === "rejected" && r.reason instanceof Error && r.reason.name === "AbortError") {
      throw r.reason;
    }
  }

  return results.map((r, i) => {
    if (r.status === "fulfilled") return r.value;
    const call = params.calls[i];
    const toolName = call != null ? call.tool : "unknown";
    return { tool: toolName, error: r.reason instanceof Error ? r.reason.message : String(r.reason) };
  });
}

// ── Evidence Block Formatting ──────────────────────────────

/**
 * Format RetrieveResult[] as semantic evidence blocks for LLM consumption.
 *
 * LiRA (arXiv:2510.05138) showed that semantic citation anchors like
 * "[Author Year; Journal]" dramatically improve citation accuracy
 * (F1 0.76 vs 0.14 for opaque IDs).
 *
 * We use "[E1]...[EN]" with rich metadata so the LLM can cite meaningfully,
 * while preserving ctx-ID for downstream reference mapping.
 */
function formatEvidenceBlocks(results: import("@/Types/Library").RetrieveResult[]): string {
  if (results.length === 0) return "No evidence found for this query.";

  const blocks = results.map((r, i) => {
    const label = `[E${i + 1}]`;
    const journal = r.quartile != null ? `${r.journal} (${r.quartile})` : r.journal;
    const ifStr = r.impactFactor != null ? `, IF=${r.impactFactor.toFixed(1)}` : "";
    const header = `${label} ${r.paperTitle} (${r.year}), ${journal}${ifStr}`;
    const page = r.pageNumber != null ? `, p.${r.pageNumber}` : "";
    const source = `paperId: ${r.paperId} | objectId: ${r.objectId}${page} | score=${r.score.toFixed(2)}`;
    const contentPreview = r.content.length > 500 ? r.content.slice(0, 500) + "..." : r.content;
    return `${header}\n${contentPreview}\n${source}`;
  });

  return (
    blocks.join("\n\n") +
    `\n\n---\nUse paperId for get_paper_details/get_references/find_similar. Use objectId (ctx-N) for citations in reports.`
  );
}

// ── LLM Argument Sanitizer ─────────────────────────────────

/**
 * Fix common LLM tool call argument mistakes before Zod validation.
 *
 * Known issues (from StepFun, Qwen, Gemini, smaller models):
 * 1. Double-encoded arrays/objects: {"arr": "[\"a\"]"} → {"arr": ["a"]}
 * 2. String numbers: {"count": "5"} → {"count": 5}
 * 3. String booleans: {"flag": "true"} → {"flag": true}
 * 4. Single value where array expected: handled by Zod coercion at schema level
 *
 * Applied recursively to all values in the parsed argument object.
 */
function sanitizeLlmArgs(value: unknown): unknown {
  if (value == null) return value;

  // String values: try to unwrap double-encoded JSON
  if (typeof value === "string") {
    const trimmed = value.trim();
    // Double-encoded array: "[\"a\", \"b\"]" or '[1, 2]'
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) return parsed.map(sanitizeLlmArgs);
      } catch {
        /* not valid JSON, keep as string */
      }
    }
    // Double-encoded object: "{\"key\": \"val\"}"
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (typeof parsed === "object" && parsed != null && !Array.isArray(parsed)) {
          return sanitizeLlmArgs(parsed);
        }
      } catch {
        /* not valid JSON, keep as string */
      }
    }
    // String "true"/"false" → boolean
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    // String number (only pure integers/decimals, not IDs like "cand-27")
    if (/^-?\d+(\.\d+)?$/.test(trimmed) && trimmed.length <= 15) {
      return Number(trimmed);
    }
    return value;
  }

  // Recursively sanitize arrays
  if (Array.isArray(value)) {
    return value.map(sanitizeLlmArgs);
  }

  // Recursively sanitize object values
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = sanitizeLlmArgs(v);
    }
    return result;
  }

  return value;
}
