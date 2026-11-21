import { z } from "zod";
import type { ToolSpec, ToolCall } from "@/Providers/LLM";
import type { SearchLibraryPolicy, ToolContext } from "./AgentLoop";
import { InternalError, BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import { checkHealth, getHealthStatus, ServiceDownError } from "@/Lib/Errors/ServiceHealth";
import {
  searchOnlineParamsSchema,
  ingestPapersParamsSchema,
  getReferencesParamsSchema,
  findSimilarParamsSchema,
  searchLibraryBaseParamsSchema,
  searchLibraryParamsSchema,
  readPaperParamsSchema,
  getPaperDetailsParamsSchema,
  addToLibraryParamsSchema,
  removePaperParamsSchema,
  askUserParamsSchema,
  batchExecuteParamsSchema,
  batchCallSchema,
  batchEnvelopeSchema,
  manageTodoParamsSchema,
  type SearchCandidate,
  type BatchResultItem,
} from "@/Types/DeepResearch";
import type { PaperMetadata, RetrieveResult, CorpusOverview, LibraryScope } from "@/Types/Library";
import { jsonrepair } from "jsonrepair";
import {
  getPaperMetadata,
  batchGetPaperSummaries,
  batchGetAbstracts,
  getCorpusOverview as repoGetCorpusOverview,
  removePaperFromLibrary,
  readPaperChunks,
  getWorkS2Id,
} from "@/Services/Library/PaperRepository";
import { addPaperToLibrary } from "@/Services/Library/Libraries";
import { searchOnly } from "@/Services/Online/CandidateSearch";
import { ingestPapers } from "@/Services/Ingestion/IngestPapers";
import { checkRequestedSources } from "@/Services/Online/SearchDispatch";
import { getPaperReferences, getPaperCitations } from "@/Services/Library/References";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { buildRetrieveResults } from "@/Services/Query/RetrievalResults";
import { getLocalSearchConfigIdentity } from "@/Services/Query/LocalSearchPolicy";
import { getSettings } from "@/Services/Settings";
import { getS2Recommendations } from "@/Providers/Search/SemanticScholar";
import { normalizeS2Paper } from "@/Providers/Search/SemanticScholar";
import { sanitizeLlmArgs, parseLlmArgs } from "@/Lib/Models/LlmToolArgs";
import { formatEvidenceBlocks, formatChunkLabel } from "@/Lib/Evidence/EvidenceBlocks";
import { limitChunksPerPaper } from "@/Services/Query/DeepResearch/EvidenceIdentity";
import { refreshPaperEvidence, registerPaperEvidence } from "@/Services/Query/DeepResearch/PaperEvidenceLedger";
import { log } from "@/Lib/Logger";
import { dedupeQueries } from "@/Lib/Query/OnlineRankScoring";
import type { QueryPlan } from "@/Types/Query";
import type { AskUserResponse } from "@/Types/DeepResearch";
import {
  searchTrialsBodySchema,
  getTrialBodySchema,
  getDrugLabelBodySchema,
  getDrugSafetyBodySchema,
} from "@/Types/Domain";
import { formatTrialList } from "@/Providers/Domain/ClinicalTrialsFormat";
import { formatDrugLabelLookup } from "@/Providers/Domain/OpenFdaFormat";
import { computeTitleFingerprint, normalizeMetadataString } from "@/Lib/Paper/WorkIdentity";
import { findExistingWork } from "@/Services/Ingestion/IngestionRepository";
import { databaseSearchSchema, databaseReadSchema } from "@/Types/Database";
import { DATABASE_PRINCIPLES, DATABASE_SOURCE_GUIDE } from "@/Providers/Domain/Databases";
import { discourseModel } from "@/Providers/Discourse/DiscourseModel";

// ── Helper: Zod v4 → JSON Schema for tool parameters ──────────

function toParams(schema: z.ZodTypeAny): Record<string, unknown> {
  // io: "input" extracts the input type, ignoring .transform()/.pipe() output types.
  // unrepresentable: "any" handles edge cases where transforms can't be expressed.
  const jsonSchema = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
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
      result[key] = (value as unknown[]).map((item: unknown) =>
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
    "Search academic databases and return candidate papers ranked by relevance + quality. Papers are NOT ingested — review candidates and use ingest_papers to selectively add the most relevant ones. Candidates have candidateIds (e.g. 'cand-1') which are NOT paperIds — you cannot use them with get_paper_details or read_paper. Each call targets ONE search topic — multiple queries should be reformulations of the same topic (synonyms, multilingual variants), NOT independent topics. For independent topics, use batch_execute with separate search_online calls. Use optional filters to narrow results (e.g. minYear: 2022, excludePaperTypes: ['preprint']).",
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

const SEARCH_LIBRARY_BASE_DESCRIPTION =
  "Semantic search across ALL libraries (not just the current research library, including papers from prior queries and other libraries). Returns evidence chunks ranked by relevance. Each result includes paperId (use this for get_paper_details, read_paper, get_references) and objectId (unique chunk ID for citations in reports). Use optional filters to narrow results (e.g. excludePaperTypes: ['preprint'], minYear: 2020, languages: ['en']). Ask one question per call: passages are ranked against the whole query, so a query joining independent questions (say, a mechanism and a reported value) ranks passages that answer only one part low. Put each part in its own call and let batch_execute run them together.";

const TOOL_SEARCH_LIBRARY: ToolSpec = {
  name: "search_library",
  description: SEARCH_LIBRARY_BASE_DESCRIPTION,
  parameters: toParams(searchLibraryBaseParamsSchema),
};

const TOOL_SEARCH_LIBRARY_WITH_DISCOURSE: ToolSpec = {
  name: "search_library",
  description: `${SEARCH_LIBRARY_BASE_DESCRIPTION} Optional sentenceFunctions (LIMITATION, GAP) restricts hits to passages labelled by the local sentence classifier on English full-text papers: most effective with LIMITATION (especially with paperIds) to inspect a study's own caveats, or with GAP to locate open bottlenecks while checking publication year against newer studies.`,
  parameters: toParams(searchLibraryParamsSchema),
};

const TOOL_READ_PAPER: ToolSpec = {
  name: "read_paper",
  description:
    "Read chunks from a single paper by zero-based chunk number range. Pass one paperId and an inclusive start/end range. Evidence results include 'chunk N' — use that number with start/end to read surrounding context. Example: if evidence shows 'chunk 45', use start=43, end=47 to read chunks around it. Max 5 chunks per call (end - start + 1 ≤ 5). For multiple papers, use batch_execute.",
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
    "Get statistical overview of the current research library: total papers, full-text vs abstract-only, journal tier distribution, year distribution. Zero cost. Note: search_library searches across ALL libraries (including papers from prior queries), while this tool only counts papers explicitly added to the current research library.",
  parameters: toParams(z.object({})),
};

const TOOL_SEARCH_CLINICAL_TRIALS: ToolSpec = {
  name: "search_clinical_trials",
  description:
    "Search ClinicalTrials.gov for current trials by condition, intervention/drug, or free text, with optional phase/status filters. Search results are discovery summaries, not cite-ready evidence: follow material NCT IDs with get_trial_details. Registry data is authoritative for current status/protocol, not automatically the preferred source for published outcome interpretation. Identical calls reuse the current DR run's snapshot cache.",
  parameters: toParams(searchTrialsBodySchema),
};

const TOOL_GET_TRIAL_DETAILS: ToolSpec = {
  name: "get_trial_details",
  description:
    "Get the full frozen snapshot for one NCT trial, including protocol, design, declared outcomes, posted per-arm results/statistics, serious adverse events, and CT.gov-linked publications with PMID/DOI when available. Use linked publications to locate the peer-reviewed primary results paper. Always checks the shared DR run snapshot first, so Evaluator and Writer see the same registry evidence Researcher fetched. Use the citation tag shown in the result; do not cite a search-list summary.",
  parameters: toParams(getTrialBodySchema),
};

const TOOL_GET_DRUG_LABEL: ToolSpec = {
  name: "get_drug_label",
  description:
    "Resolve an ingredient/brand/product name to current FDA Structured Product Label candidates, or fetch one exact SPL set by setId. Multiple matches are never selected silently: inspect brand/application/product type/route and call again with the chosen setId. Only a unique or explicitly selected label becomes cite-ready evidence. Use the selected SPL for current labeled uses, dosage, contraindications, warnings, and regulatory wording. Say individually FDA-approved only when its application context supports that wording; OTC monograph/unclassified SPL records are not product-specific approval evidence. A label is not an independent replication of the trials summarized in it.",
  parameters: toParams(getDrugLabelBodySchema),
};

const TOOL_GET_DRUG_SAFETY: ToolSpec = {
  name: "get_drug_safety",
  description:
    "Get a frozen openFDA FAERS spontaneous-report signal summary for a drug: matching, serious, and death-outcome report-record counts plus top MedDRA reaction report counts. This is hypothesis-generating signal evidence only. It has no exposure denominator and cannot support incidence, prevalence, causality, comparative safety, or absence-of-risk claims. No indication filter is exposed because openFDA cannot safely bind the indication and target drug to the same drug entry. Identical calls reuse the current DR run snapshot.",
  parameters: toParams(getDrugSafetyBodySchema),
};

// Principles stay in every step's context; per-source details are read once via database_guide.
const DATABASE_TOOLS: ToolSpec[] = [
  {
    name: "search_database",
    description: `${DATABASE_PRINCIPLES}\nCall database_guide for each source's coverage and query inputs, the dedicated ClinicalTrials.gov/openFDA tools, record sections and suggested query orders.`,
    parameters: toParams(databaseSearchSchema),
  },
  {
    name: "get_database_record",
    description:
      "Read a selected scientific database record by source and exact returned ID. Freezes complete source response for this run. Use section=all/raw or a returned section ID, then cursor=nextCursor to continue without losing content. Cite only the returned evidence tag; inspect source-specific coverage limits.",
    parameters: toParams(databaseReadSchema),
  },
  {
    name: "database_guide",
    description:
      "Read each scientific database's coverage, accepted query syntax and IDs, the related ClinicalTrials.gov/openFDA tools, record sections and suggested cross-source query orders. Read it before querying a source you have not used in this run. Zero cost.",
    parameters: toParams(z.object({})),
  },
];

const TOOL_ADD_TO_LIBRARY: ToolSpec = {
  name: "add_to_library",
  description: "Tag a paper from another library into the research library. Instant operation — no data is copied.",
  parameters: toParams(addToLibraryParamsSchema),
};

const TOOL_REMOVE_PAPER: ToolSpec = {
  name: "remove_paper",
  description:
    "Remove a low-quality or irrelevant paper from the research library. Provide a reason (logged for audit trail).",
  parameters: toParams(removePaperParamsSchema),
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
    "Execute multiple independent data/evidence tool calls in parallel. Each call runs independently — no data passing between calls. Every call needs its own `tool` and `arguments` object, also when the same tool repeats. Never include batch_execute or manage_todo inside calls; put manage_todo next to batch_execute in the same reply. Max 20 calls total. Local-only tools (get_paper_details, read_paper, search_library, get_corpus_overview) can fill all 20 slots; network tools (search_online, ingest_papers, get_references) limited to 10.",
  parameters: toParams(batchExecuteParamsSchema),
};

const TOOL_MANAGE_TODO: ToolSpec = {
  name: "manage_todo",
  description:
    "Manage your task plan. Actions: 'plan' (create/replace full task list), 'check' (mark done with structured output), 'skip' (mark skipped with reason). You MUST create a plan before taking any other action. Check items as you complete them — when all items are done, you finish automatically.",
  parameters: toParams(manageTodoParamsSchema),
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
  TOOL_MANAGE_TODO,
];

export const RESEARCH_AGENT_TOOLS: ToolSpec[] = [
  ...DATABASE_TOOLS,
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_SEARCH_ONLINE,
  TOOL_INGEST_PAPERS,
  TOOL_GET_REFERENCES,
  TOOL_FIND_SIMILAR,
  TOOL_SEARCH_CLINICAL_TRIALS,
  TOOL_GET_TRIAL_DETAILS,
  TOOL_GET_DRUG_LABEL,
  TOOL_GET_DRUG_SAFETY,
  TOOL_ASK_USER,
  TOOL_BATCH_EXECUTE,
  TOOL_MANAGE_TODO,
];

export const EVALUATOR_TOOLS: ToolSpec[] = [
  ...DATABASE_TOOLS,
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_SEARCH_CLINICAL_TRIALS,
  TOOL_GET_TRIAL_DETAILS,
  TOOL_GET_DRUG_LABEL,
  TOOL_GET_DRUG_SAFETY,
  TOOL_REMOVE_PAPER,
  TOOL_ASK_USER,
  TOOL_BATCH_EXECUTE,
  TOOL_MANAGE_TODO,
];

export const WRITER_TOOLS: ToolSpec[] = [
  ...DATABASE_TOOLS,
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_SEARCH_CLINICAL_TRIALS,
  TOOL_GET_TRIAL_DETAILS,
  TOOL_GET_DRUG_LABEL,
  TOOL_GET_DRUG_SAFETY,
  TOOL_ASK_USER,
  TOOL_BATCH_EXECUTE,
  TOOL_MANAGE_TODO,
];

export const REVIEWER_TOOLS: ToolSpec[] = [
  ...DATABASE_TOOLS,
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_GET_CORPUS_OVERVIEW,
  TOOL_SEARCH_CLINICAL_TRIALS,
  TOOL_GET_TRIAL_DETAILS,
  TOOL_GET_DRUG_LABEL,
  TOOL_GET_DRUG_SAFETY,
  TOOL_BATCH_EXECUTE,
  TOOL_MANAGE_TODO,
];

/**
 * Resolve role tool specs against runtime capabilities. Exposes `sentenceFunctions` on
 * `search_library` only when a local discourse classifier is installed so agents never see a
 * parameter that would fail on every call.
 */
export function resolveTools(tools: readonly ToolSpec[], discourseAvailable = discourseModel() != null): ToolSpec[] {
  const searchTool = discourseAvailable ? TOOL_SEARCH_LIBRARY_WITH_DISCOURSE : TOOL_SEARCH_LIBRARY;
  return tools.map((tool) => (tool.name === "search_library" ? searchTool : tool));
}

// ── Tool Execution ──────────────────────────────────────────

export async function executeTool(call: ToolCall, ctx: ToolContext): Promise<{ result: string; isTerminal: boolean }> {
  // Enforce role-based tool access — reject tools not in this role's tool set
  if (ctx.allowedTools != null && !ctx.allowedTools.has(call.name)) {
    log.warn({ module: "DR" }, `${ctx.agentId} tried to call "${call.name}" which is not in its tool set`);
    return {
      result: `ERROR: Tool "${call.name}" is not available to you. Your available tools are: ${[...ctx.allowedTools].join(", ")}. Use only these tools.`,
      isTerminal: false,
    };
  }

  const emit = ctx.emitDrEvent ?? ctx.write;
  // The page shows the arguments the call runs with, repaired from the model's text; text that no
  // repair parses is shown as written, and the call fails. `callId` ties a call's later progress to
  // it: calls in one step or one batch_execute run together.
  let args: unknown;
  try {
    args = sanitizeLlmArgs(JSON.parse(jsonrepair(call.arguments)));
  } finally {
    const detail = args === undefined ? call.arguments : JSON.stringify(args);
    emit("dr_agent_tool", { agentId: ctx.agentId, tool: call.name, callId: call.id, detail });
  }

  switch (call.name) {
    case "search_online": {
      const params = parseLlmArgs(searchOnlineParamsSchema, args);
      const { candidates, diagnostics } = await executeSearchOnline(params, ctx);
      const diag = diagnostics.length > 0 ? `\n\nNote: ${diagnostics.join("; ")}` : "";
      if (candidates.length === 0) {
        const parts = ["No papers found."];
        parts.push(`Searched: ${params.queries.map((q) => `"${q}"`).join(", ")}`);
        if (params.sources != null && params.sources.length > 0) parts.push(`Sources: ${params.sources.join(", ")}`);
        if (params.filters != null) {
          const active = Object.entries(params.filters)
            .filter(([, v]) => v != null)
            .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
          if (active.length > 0) parts.push(`Filters: ${active.join(", ")}`);
        }
        if (diag.length > 0) parts.push(diag.trim());
        parts.push(
          "Try different keywords, remove filters, or use batch_execute with separate search_online calls for different topics.",
        );
        return { result: parts.join("\n"), isTerminal: false };
      }
      return { result: formatCandidateList(candidates) + diag, isTerminal: false };
    }
    case "ingest_papers": {
      const params = parseLlmArgs(ingestPapersParamsSchema, args);
      const result = await executeIngestPapers(params, ctx, call.id);
      ctx.searchLibraryCache.clear();
      return { result, isTerminal: false };
    }
    case "get_references": {
      const params = parseLlmArgs(getReferencesParamsSchema, args);
      const { candidates, notes } = await executeGetReferences(params, ctx);
      if (candidates.length === 0) {
        return {
          result:
            "No references/citations returned by the available sources. This does not establish that the paper has none.",
          isTerminal: false,
        };
      }
      return { result: formatCandidateList(candidates, notes), isTerminal: false };
    }
    case "find_similar": {
      const params = parseLlmArgs(findSimilarParamsSchema, args);
      const candidates = await executeFindSimilar(params, ctx);
      if (candidates.length === 0) {
        return {
          result: "No similar papers found. Try get_references instead, or search_online with different queries.",
          isTerminal: false,
        };
      }
      return { result: formatCandidateList(candidates), isTerminal: false };
    }
    case "search_library": {
      const params = parseLlmArgs(searchLibraryParamsSchema, args);
      const found = await executeSearchLibrary(params, ctx);
      // Registered structurally: the Writer reads evidence from the registry, not message history.
      const chunks = registerPaperEvidence(ctx.evidenceRegistry, found, ctx.domainEvidenceStore.listClinicalTrials());
      if (chunks.length === 0) {
        const parts = [`No evidence found. Query: "${params.query}"`];
        if (params.paperIds != null && params.paperIds.length > 0)
          parts.push(`Paper scope: ${params.paperIds.join(", ")}`);
        if (params.filters != null) {
          const active = Object.entries(params.filters)
            .filter(([, v]) => v != null)
            .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
          if (active.length > 0) parts.push(`Filters: ${active.join(", ")}`);
        }
        if (params.sentenceFunctions != null && params.sentenceFunctions.length > 0) {
          parts.push(
            `Sentence functions: ${params.sentenceFunctions.join(", ")} (only passages labelled by the local classifier on English full-text papers; some fields rarely write explicit limitation sections)`,
          );
        }
        parts.push(
          params.sentenceFunctions != null && params.sentenceFunctions.length > 0
            ? "Try searching again without sentenceFunctions, use different keywords, remove paperIds to search all papers, or check if papers are ingested with full text."
            : "Try different keywords, remove paperIds to search all papers, or check if papers are ingested with full text.",
        );
        return { result: parts.join("\n"), isTerminal: false };
      }
      // Trace how much the repeat collapse saves, so the next E2E can measure it per agent.
      const repeated = chunks.filter((chunk) => ctx.shownEvidence?.has(chunk.objectId) === true);
      if (repeated.length > 0) {
        ctx.tracer?.event("dr_evidence_reuse", {
          attrs: {
            agentId: ctx.agentId,
            returned: chunks.length,
            repeated: repeated.length,
            charsSaved: repeated.reduce((sum, chunk) => sum + chunk.content.length, 0),
          },
        });
      }
      // DR roles get each paper's abstract once, with its first passage (11-15, user); the follow-up does not.
      const given = ctx.givenAbstracts;
      const abstracts =
        given != null
          ? {
              byPaper: batchGetAbstracts([
                ...new Set(chunks.filter((chunk) => !given.has(chunk.paperId)).map((chunk) => chunk.paperId)),
              ]),
              given,
            }
          : undefined;
      return {
        result: formatEvidenceBlocks(chunks, ctx.shortTagRegistry, ctx.shownEvidence, abstracts),
        isTerminal: false,
      };
    }
    case "read_paper": {
      const params = parseLlmArgs(readPaperParamsSchema, args);
      const chunks = registerPaperEvidence(
        ctx.evidenceRegistry,
        executeReadPaper(params, ctx),
        ctx.domainEvidenceStore.listClinicalTrials(),
      );
      if (chunks.length === 0) {
        return { result: "No chunks found for the given paper/page range.", isTerminal: false };
      }
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const paper = chunks[0]!;
      const studyUnits =
        (paper.linkedNctIds?.length ?? 0) > 0 ? ` | studyUnit:${paper.linkedNctIds?.join(",") ?? ""}` : "";
      const header = `Paper: ${paper.paperTitle} (${paper.year}) | ${paper.journal || "journal n/a"} | DOI:${paper.doi ?? "n/a"} | PMID:${paper.pmid ?? "n/a"} | sourceUnit:${paper.sourceUnit ?? paper.paperId}${studyUnits}\n---`;
      const body = chunks
        .map((c) => {
          const typeTag = c.chunkType !== "text" ? ` [${c.chunkType}]` : "";
          const cl = formatChunkLabel(c.chunkIndex);
          // Match search_library: short [E#] tag when a section registry is active, else the canonical objectId.
          const tag = ctx.shortTagRegistry != null ? ctx.shortTagRegistry.tagFor(c.objectId) : c.objectId;
          return `[${tag}]${cl ? ` ${cl}` : ""}${typeTag}\n${c.content}`;
        })
        .join("\n\n");
      return { result: `${header}\n${body}`, isTerminal: false };
    }
    case "get_paper_details": {
      const params = parseLlmArgs(getPaperDetailsParamsSchema, args);
      const details = executeGetPaperDetails(params, ctx);
      return { result: JSON.stringify(details), isTerminal: false };
    }
    case "get_corpus_overview": {
      const overview = executeGetCorpusOverview(ctx);
      return { result: JSON.stringify(overview), isTerminal: false };
    }
    case "database_guide":
      return { result: DATABASE_SOURCE_GUIDE, isTerminal: false };
    case "search_database": {
      const params = parseLlmArgs(databaseSearchSchema, args);
      const page = await ctx.domainEvidenceStore.databases.search(params, ctx.signal);
      return { result: JSON.stringify(page), isTerminal: false };
    }
    case "get_database_record": {
      const params = parseLlmArgs(databaseReadSchema, args);
      const evidence = await ctx.domainEvidenceStore.databases.read(params, ctx.signal);
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      return {
        result: ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry, { databaseRead: params }),
        isTerminal: false,
      };
    }
    case "search_clinical_trials": {
      const params = parseLlmArgs(searchTrialsBodySchema, args);
      const { trials, page, cacheHit } = await ctx.domainEvidenceStore.searchTrials(params, ctx.signal);
      const source = cacheHit
        ? "Run snapshot cache hit (no ClinicalTrials.gov request)."
        : "Live ClinicalTrials.gov response cached for this DR run.";
      return { result: `${source}\n\n${formatTrialList(trials, page)}`, isTerminal: false };
    }
    case "get_trial_details": {
      const params = parseLlmArgs(getTrialBodySchema, args);
      const { evidence, cacheHit } = await ctx.domainEvidenceStore.getTrialDetail(params.nctId, ctx.signal);
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      refreshPaperEvidence(ctx.evidenceRegistry, ctx.domainEvidenceStore.listClinicalTrials());
      const source = cacheHit
        ? "Frozen run snapshot reused; no live request was made."
        : "Live detail frozen into the shared DR run snapshot.";
      return {
        result: `${source}\n\n${ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry, { trialRead: params })}`,
        isTerminal: false,
      };
    }
    case "get_drug_label": {
      const params = parseLlmArgs(getDrugLabelBodySchema, args);
      const { lookup, evidence, cacheHit } = await ctx.domainEvidenceStore.getDrugLabel(params, ctx.signal);
      if (evidence == null) {
        return { result: formatDrugLabelLookup(lookup, params.sections, params), isTerminal: false };
      }
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      const source = cacheHit
        ? "Run snapshot cache hit (no openFDA label request)."
        : "Live FDA label frozen for this DR run.";
      return {
        result: `${source}\n\n${ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry, {
          labelSections: params.sections,
          labelRead: params,
        })}`,
        isTerminal: false,
      };
    }
    case "get_drug_safety": {
      const params = parseLlmArgs(getDrugSafetyBodySchema, args);
      const { evidence, cacheHit } = await ctx.domainEvidenceStore.getDrugSafety(params, ctx.signal);
      if (evidence == null) {
        return {
          result: `No matching FAERS report records were found for ${params.drugName}. Absence of reports is not evidence of absence of risk.`,
          isTerminal: false,
        };
      }
      ctx.evidenceRegistry?.set(evidence.canonicalId, evidence);
      const source = cacheHit
        ? "Run snapshot cache hit (no openFDA FAERS request)."
        : "Live openFDA FAERS aggregate frozen for this DR run.";
      return {
        result: `${source}\n\n${ctx.domainEvidenceStore.formatForAgent(evidence, ctx.shortTagRegistry)}`,
        isTerminal: false,
      };
    }
    case "add_to_library": {
      const params = parseLlmArgs(addToLibraryParamsSchema, args);
      executeAddToLibrary(params, ctx);
      ctx.searchLibraryCache.clear();
      return { result: `Paper ${params.sourceWorkId} tagged to research library.`, isTerminal: false };
    }
    case "remove_paper": {
      const params = parseLlmArgs(removePaperParamsSchema, args);
      executeRemovePaper(params, ctx);
      ctx.searchLibraryCache.clear();
      return { result: `Paper ${params.paperId} removed: ${params.reason}`, isTerminal: false };
    }
    case "ask_user": {
      const params = parseLlmArgs(askUserParamsSchema, args);
      const response = await executeAskUser(params, ctx);
      return { result: JSON.stringify(response), isTerminal: false };
    }
    case "batch_execute": {
      const { calls } = parseLlmArgs(batchEnvelopeSchema, nestFlattenedBatchArguments(args));
      const results = await executeBatchExecute(calls, ctx);
      return { result: JSON.stringify(results), isTerminal: false };
    }
    case "manage_todo": {
      const params = parseLlmArgs(manageTodoParamsSchema, args);
      if (ctx.todoState == null) throw new InternalError("TodoState not initialized for this role");
      switch (params.action) {
        case "plan": {
          if (params.items == null || params.items.length === 0) {
            throw new BadRequestError("manage_todo(plan) requires non-empty 'items' array");
          }
          ctx.todoState.plan(params.items);
          break;
        }
        case "check": {
          if (params.itemId == null) throw new BadRequestError("manage_todo(check) requires 'itemId'");
          const rawOutput = params.output ?? {};
          const validatedOutput = ctx.todoOutputValidator?.(params.itemId, rawOutput) ?? rawOutput;
          ctx.todoState.check(params.itemId, validatedOutput);
          break;
        }
        case "skip": {
          if (params.itemId == null) throw new BadRequestError("manage_todo(skip) requires 'itemId'");
          if (params.reason == null) throw new BadRequestError("manage_todo(skip) requires 'reason'");
          ctx.todoState.skip(params.itemId, params.reason);
          break;
        }
      }
      const snapshot = ctx.todoState.snapshot();
      const doneCount = snapshot.filter((i) => i.status === "done").length;
      const skippedCount = snapshot.filter((i) => i.status === "skipped").length;
      emit("dr_todo_update", {
        agentId: ctx.agentId,
        action: params.action,
        itemId: params.itemId,
        snapshot,
      });
      return {
        result: `Todo updated. ${ctx.todoState.pendingCount()} pending, ${doneCount} done, ${skippedCount} skipped.`,
        isTerminal: false,
      };
    }
    default:
      throw new InternalError(`Unknown tool: ${call.name}`);
  }
}

// ── Candidate Formatting ────────────────────────────────────

/** Format SearchCandidate[] for agent consumption — includes quality signals for decision-making. */
function formatCandidateList(candidates: SearchCandidate[], notes?: Map<string, string[]>): string {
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

async function executeSearchOnline(
  params: z.infer<typeof searchOnlineParamsSchema>,
  ctx: ToolContext,
): Promise<{ candidates: SearchCandidate[]; diagnostics: string[] }> {
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");
  checkRequestedSources(params.sources);

  // Query-level cache: avoid redundant external API calls for identical queries
  const mergedFilters = { ...params.filters, ...ctx.userFilters };
  const effectiveMaxResults = params.maxResultsPerQuery ?? DR_MAX_SEARCH_RESULTS;
  const queryHash = [
    params.queries
      .map((q) => q.trim().toLowerCase())
      .sort()
      .join("|"),
    params.sources?.sort().join(",") ?? "",
    JSON.stringify(mergedFilters),
    String(effectiveMaxResults),
  ].join("||");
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

async function executeIngestPapers(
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
      `Candidate IDs come from search_online/get_references/find_similar results (e.g. "cand-abc123"), NOT from paperId or objectId. ` +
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
  // An embedding failure ends the run only when the service is down (auth failure recorded by the
  // health tracker). A batch that timed out after its retries is a failure of this call's papers: they
  // were removed by the pipeline and can be ingested again. Three researchers died on one such timeout
  // in the 10-24 BNCT E2E and took the whole round with them.
  const embeddingDown = result.embedFailed === true ? getHealthStatus("embedding") : null;
  if (embeddingDown != null) throw new ServiceDownError("embedding", embeddingDown);
  for (const paperId of result.ingested) ctx.ingestedPaperIds?.add(paperId);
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
async function executeGetReferences(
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
    const existing = findExistingWork(paper.doi ?? null, computeTitleFingerprint(paper.title, paper.authors), true);
    if (existing != null) flags.push(`IN LIBRARY as ${existing.id}`);
    if (flags.length > 0) notes.set(candidate.candidateId, flags);
  });
  return { candidates, notes };
}

async function executeFindSimilar(
  params: z.infer<typeof findSimilarParamsSchema>,
  ctx: ToolContext,
): Promise<SearchCandidate[]> {
  if (ctx.candidateCache == null) throw new InternalError("CandidateCache not initialized");

  const s2Id = getWorkS2Id(params.paperId);
  if (s2Id == null) {
    throw new BadRequestError(
      `Paper "${params.paperId}" has no Semantic Scholar ID or DOI — cannot find similar papers. ` +
        `Try search_online with the paper's topic instead.`,
    );
  }

  const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
  const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

  const recs = await getS2Recommendations([s2Id], [], params.limit, apiKey, ctx.signal);
  if (recs.length === 0) return [];

  const normalized = recs.map((p) => normalizeS2Paper(p));
  return ctx.candidateCache.addCandidates(normalized);
}

async function executeSearchLibrary(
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
  // A policy spreads the page across papers. It applies only to open searches; a call that names
  // paperIds wants those papers' chunks.
  const policy = params.paperIds == null ? (ctx.searchLibraryPolicy ?? DEFAULT_SEARCH_LIBRARY_POLICY) : undefined;
  // Named papers are searched wherever they are stored, as read_paper reads them: a paper the user
  // cited with @ may sit outside the run's libraries. The scope limits open searches.
  const scope: LibraryScope = params.paperIds == null ? searchedLibraries(ctx) : "all";
  const cacheKey = JSON.stringify([
    configIdentity,
    params.query.trim(),
    params.paperIds === undefined ? null : [...params.paperIds].sort(),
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
    paperIds: params.paperIds,
    topK: policy == null ? topK : topK * POLICY_RECALL_MULTIPLIER,
    filters: hasFilters ? mergedFilters : undefined,
    sentenceFunctions,
    tracer: ctx.tracer,
  });

  const fused = buildRetrieveResults(candidates, ctx.signal, sentenceFunctions != null);
  const results = policy == null ? fused : limitChunksPerPaper(fused, policy.maxChunksPerPaper, topK);
  ctx.signal?.throwIfAborted();
  if (getLocalSearchConfigIdentity() === configIdentity) ctx.searchLibraryCache.set(cacheKey, results);
  return results;
}

function executeReadPaper(params: z.infer<typeof readPaperParamsSchema>, _ctx: ToolContext): RetrieveResult[] {
  const rows = readPaperChunks(params.paperIds, params.topK, params.startChunk, params.endChunk);

  const workIds = [...new Set(rows.map((r) => r.workId).filter((id): id is string => id != null))];
  const metaMap = batchGetPaperSummaries(workIds);

  return rows.map((r) => {
    const meta = r.workId != null ? metaMap.get(r.workId) : undefined;
    return {
      objectId: r.objectId,
      paperId: r.workId ?? "",
      chunkIndex: r.chunkIndex,
      content: r.content,
      score: 1.0,
      paperTitle: meta?.title ?? r.workTitle ?? "Untitled",
      authors: meta?.authors ?? [],
      journal: meta?.journal ?? normalizeMetadataString(r.workJournal) ?? "",
      year: meta?.year ?? r.workYear ?? 0,
      doi: meta?.doi ?? r.workDoi ?? null,
      pmid: meta?.pmid ?? null,
      impactFactor: meta?.impactFactor ?? null,
      quartile: meta?.quartile ?? null,
      chunkType: "text" as const,
      pageNumber: r.pageNum,
      fullTextAvailable: meta?.fullTextAvailable ?? true,
      fulltextSource: meta?.fulltextSource ?? r.fulltextSource ?? null,
    };
  });
}

function executeGetPaperDetails(params: z.infer<typeof getPaperDetailsParamsSchema>, ctx: ToolContext): PaperMetadata {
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

function executeGetCorpusOverview(ctx: ToolContext): CorpusOverview {
  return repoGetCorpusOverview(homeLibrary(ctx));
}

function executeAddToLibrary(params: z.infer<typeof addToLibraryParamsSchema>, ctx: ToolContext): void {
  addPaperToLibrary(params.sourceWorkId, homeLibrary(ctx));
}

function executeRemovePaper(params: z.infer<typeof removePaperParamsSchema>, ctx: ToolContext): void {
  removePaperFromLibrary(params.paperId, homeLibrary(ctx));
  log.info({ module: "DR" }, `Removed paper ${params.paperId}: ${params.reason}`);
}

async function executeAskUser(params: z.infer<typeof askUserParamsSchema>, ctx: ToolContext): Promise<AskUserResponse> {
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

/** Compact summary of tool call arguments for batch_execute result attribution. */
function summarizeArgs(args: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(args)) {
    if (v == null) continue;
    const s = typeof v === "string" ? v : JSON.stringify(v);
    parts.push(`${k}=${s.length > 60 ? s.slice(0, 57) + "..." : s}`);
  }
  return parts.join(" ").slice(0, 120);
}

/**
 * Models sometimes write a batched call as {tool, source, id} instead of {tool, arguments: {source, id}}.
 * Only a call with no `arguments` key is rewritten; the schema still validates the result.
 */
export function nestFlattenedBatchArguments(args: unknown): unknown {
  if (args == null || typeof args !== "object" || !("calls" in args) || !Array.isArray(args.calls)) return args;
  const calls: unknown[] = args.calls.map((call: unknown) => {
    if (call == null || typeof call !== "object" || Array.isArray(call) || "arguments" in call) return call;
    const entries = Object.entries(call);
    const tool = entries.find(([key]) => key === "tool")?.[1];
    return { tool, arguments: Object.fromEntries(entries.filter(([key]) => key !== "tool")) };
  });
  return { ...args, calls };
}

function normalizeBatchToolName(toolName: string, allowedTools?: ReadonlySet<string>): string {
  if (allowedTools == null || allowedTools.has(toolName)) return toolName;

  const proxyPrefix = "default_api:";
  if (toolName.startsWith(proxyPrefix)) {
    const unprefixed = toolName.slice(proxyPrefix.length);
    if (allowedTools.has(unprefixed)) return unprefixed;
  }

  return toolName;
}

async function executeBatchExecute(rawCalls: unknown[], ctx: ToolContext): Promise<BatchResultItem[]> {
  const FORBIDDEN = new Set(["batch_execute", "manage_todo"]);
  const LOCAL_READONLY = new Set(["get_paper_details", "get_corpus_overview", "read_paper", "search_library"]);
  // Each call is checked on its own: a malformed call is answered with its error and the others still
  // run, so one slip does not discard the evidence the rest would have returned.
  const entries = rawCalls.map((raw, i) => {
    const parsed = batchCallSchema.safeParse(raw);
    if (parsed.success) {
      return { call: { ...parsed.data, tool: normalizeBatchToolName(parsed.data.tool, ctx.allowedTools) } };
    }
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "call"}: ${issue.message}`);
    return {
      tool:
        raw != null && typeof raw === "object" && "tool" in raw && typeof raw.tool === "string" ? raw.tool : "unknown",
      error: `Call ${i + 1} was not run. Every call needs {"tool": string, "arguments": object} (${issues.join("; ")})`,
    };
  });
  const calls = entries.flatMap((entry) => (entry.call != null ? [entry.call] : []));
  const nonLocalCount = calls.filter((c) => !LOCAL_READONLY.has(c.tool)).length;
  if (nonLocalCount > 10) throw new BadRequestError(`batch_execute: max 10 non-local calls, got ${nonLocalCount}`);

  const results = await Promise.allSettled(
    calls.map(async (call) => {
      if (FORBIDDEN.has(call.tool)) throw new BadRequestError(`Cannot nest ${call.tool} inside batch_execute`);
      // Enforce role-based tool access per independent call: one invalid member must not discard
      // successful evidence returned by the rest of the batch.
      if (ctx.allowedTools != null && !ctx.allowedTools.has(call.tool)) {
        throw new BadRequestError(
          `Tool "${call.tool}" is not available to this role. Available: ${[...ctx.allowedTools].join(", ")}`,
        );
      }
      const toolCall: ToolCall = {
        id: `batch-${call.tool}-${Math.random().toString(36).slice(2, 8)}`,
        name: call.tool,
        arguments: JSON.stringify(call.arguments),
      };
      const outcome = await executeTool(toolCall, ctx);
      return { tool: call.tool, args: summarizeArgs(call.arguments), result: outcome.result };
    }),
  );

  for (const r of results) {
    if (r.status === "rejected" && r.reason instanceof Error) {
      if (r.reason.name === "AbortError") throw r.reason;
      if (r.reason instanceof ServiceDownError) throw r.reason;
    }
  }

  let ran = 0;
  return entries.map((entry): BatchResultItem => {
    if (entry.call == null) return { tool: entry.tool, args: "", error: entry.error };
    const r = results[ran++];
    if (r?.status === "fulfilled") return r.value;
    return {
      tool: entry.call.tool,
      args: summarizeArgs(entry.call.arguments),
      error: r?.reason instanceof Error ? r.reason.message : String(r?.reason),
    };
  });
}
