/** DR tool definitions (name, description, JSON-schema parameters) and the tool set each role is given. */

import { z } from "zod";
import type { ToolSpec } from "@/Providers/LLM";
import type { LibraryScope } from "@/Types/Library";
import {
  searchOnlineParamsSchema,
  ingestPapersParamsSchema,
  getReferencesParamsSchema,
  searchLibraryBaseParamsSchema,
  searchLibraryParamsSchema,
  readPaperParamsSchema,
  getPaperDetailsParamsSchema,
  addToLibraryParamsSchema,
  removePaperParamsSchema,
  askUserParamsSchema,
  batchExecuteParamsSchema,
  manageTodoParamsSchema,
} from "@/Types/DrTools";
import {
  searchTrialsBodySchema,
  getTrialBodySchema,
  getDrugLabelBodySchema,
  getDrugSafetyBodySchema,
} from "@/Types/Domain";
import {
  databaseSearchSchema,
  databaseReadSchema,
  getLiveDatabaseSearchSchema,
  getLiveDatabaseReadSchema,
} from "@/Types/Database";
import { findSearchProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { DATABASE_PRINCIPLES } from "@/Providers/Domain/Databases";
import { discourseModel } from "@/Providers/Discourse/DiscourseModel";
import { getSettings } from "@/Services/Settings";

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
    "Search academic databases and return candidate papers ranked by relevance + quality. Papers are NOT ingested: review candidates and use ingest_papers to selectively add the most relevant ones. Candidates have candidateIds (e.g. 'cand-1') which are NOT paperIds, so you cannot use them with get_paper_details or read_paper. Each call targets ONE search topic; multiple queries should be reformulations of the same topic (synonyms, multilingual variants), NOT independent topics. For independent topics, use batch_execute with separate search_online calls. Use optional filters object to narrow results (e.g. filters: { minYear: 2022, excludePaperTypes: ['preprint'] }).",
  parameters: toParams(searchOnlineParamsSchema),
};

const TOOL_INGEST_PAPERS: ToolSpec = {
  name: "ingest_papers",
  description:
    "Download, OCR, chunk, and embed selected candidate papers into the research library. Pass candidateIds from search_online / get_references results. Use 'search_library' afterwards to find specific evidence within ingested papers.",
  parameters: toParams(ingestPapersParamsSchema),
};

const TOOL_GET_REFERENCES: ToolSpec = {
  name: "get_references",
  description:
    "Get the reference list (backward citations) or citing papers (forward citations) of a paper. Returns candidate metadata; use ingest_papers to selectively add relevant ones.",
  parameters: toParams(getReferencesParamsSchema),
};

const SEARCH_LIBRARY_ALL_PREFIX =
  "Semantic search across ALL libraries (not just the current research library, including papers from prior queries and other libraries).";
const SEARCH_LIBRARY_SCOPED_PREFIX =
  "Semantic search within the current library (open searches are scoped to this library; passing paperIds searches those named papers directly).";
const SEARCH_LIBRARY_BODY_PREFIX =
  "Returns evidence chunks ranked by relevance. Each result includes paperId (use this for ";
const SEARCH_LIBRARY_BODY_MIDDLE =
  ") and objectId (unique chunk ID for citations in reports). Use optional filters object to narrow results (e.g. filters: { excludePaperTypes: ['preprint'], minYear: 2020, languages: ['en'] }). Ask one question per call: passages are ranked against the whole query, so a query joining independent questions (say, a mechanism and a reported value) ranks passages that answer only one part low. ";
const SEARCH_LIBRARY_BATCH_SENTENCE = "Put each part in its own call and let batch_execute run them together.";
const SEARCH_LIBRARY_SINGLE_SENTENCE = "Put each part in its own call.";
const SEARCH_LIBRARY_DISCOURSE_SUFFIX =
  "Optional sentenceFunctions (LIMITATION, GAP) restricts hits to passages labelled by the local sentence classifier on English full-text papers: most effective with LIMITATION (especially with paperIds) to inspect a study's own caveats, or with GAP to locate open bottlenecks while checking publication year against newer studies.";

function buildSearchLibraryBody(hasGetReferences: boolean, hasBatchExecute: boolean): string {
  const targets = hasGetReferences ? "get_paper_details, read_paper, get_references" : "get_paper_details, read_paper";
  const tail = hasBatchExecute ? SEARCH_LIBRARY_BATCH_SENTENCE : SEARCH_LIBRARY_SINGLE_SENTENCE;
  return `${SEARCH_LIBRARY_BODY_PREFIX}${targets}${SEARCH_LIBRARY_BODY_MIDDLE}${tail}`;
}

const SEARCH_LIBRARY_BASE_DESCRIPTION = `${SEARCH_LIBRARY_ALL_PREFIX} ${buildSearchLibraryBody(true, true)}`;

const TOOL_SEARCH_LIBRARY: ToolSpec = {
  name: "search_library",
  description: SEARCH_LIBRARY_BASE_DESCRIPTION,
  parameters: toParams(searchLibraryBaseParamsSchema),
};

const TOOL_SEARCH_LIBRARY_WITH_DISCOURSE: ToolSpec = {
  name: "search_library",
  description: `${SEARCH_LIBRARY_BASE_DESCRIPTION} ${SEARCH_LIBRARY_DISCOURSE_SUFFIX}`,
  parameters: toParams(searchLibraryParamsSchema),
};

function searchLibraryToolForScope(
  discourseAvailable: boolean,
  searchScope: LibraryScope,
  hasGetReferences: boolean,
  hasBatchExecute: boolean,
): ToolSpec {
  const base = discourseAvailable ? TOOL_SEARCH_LIBRARY_WITH_DISCOURSE : TOOL_SEARCH_LIBRARY;
  const prefix = searchScope === "all" ? SEARCH_LIBRARY_ALL_PREFIX : SEARCH_LIBRARY_SCOPED_PREFIX;
  const body = buildSearchLibraryBody(hasGetReferences, hasBatchExecute);
  const full = `${prefix} ${body}`;
  return {
    ...base,
    description: discourseAvailable ? `${full} ${SEARCH_LIBRARY_DISCOURSE_SUFFIX}` : full,
  };
}

const TOOL_READ_PAPER: ToolSpec = {
  name: "read_paper",
  description:
    "Read chunks from a single paper by zero-based chunk number range. Pass one paperId and an inclusive start/end range. Evidence results include 'chunk N'; use that number with start/end to read surrounding context. Example: if evidence shows 'chunk 45', use start=43, end=47 to read chunks around it. Max 5 chunks per call (end - start + 1 ≤ 5). For multiple papers, use batch_execute.",
  parameters: toParams(readPaperParamsSchema),
};

const TOOL_GET_PAPER_DETAILS: ToolSpec = {
  name: "get_paper_details",
  description:
    "Get complete metadata for a paper by its paperId (NOT objectId). Returns full abstract, authors, journal with IF/quartile, citation count. Zero cost (local DB query). The paperId comes from search_library results, ingest_papers output, or get_corpus_overview.",
  parameters: toParams(getPaperDetailsParamsSchema),
};

const CORPUS_OVERVIEW_SCOPED_DESCRIPTION =
  "Get statistical overview of the current library: total papers, full-text vs abstract-only, journal tier distribution, year distribution. Zero cost.";

const TOOL_GET_CORPUS_OVERVIEW: ToolSpec = {
  name: "get_corpus_overview",
  description:
    "Get statistical overview of the current research library: total papers, full-text vs abstract-only, journal tier distribution, year distribution. Zero cost. Note: search_library searches across ALL libraries (including papers from prior queries), while this tool only counts papers explicitly added to the current research library.",
  parameters: toParams(z.object({})),
};

const TOOL_SEARCH_CLINICAL_TRIALS: ToolSpec = {
  name: "search_clinical_trials",
  description:
    "Search ClinicalTrials.gov for current trials by condition, intervention/drug, or free text, with optional phase/status filters. Search results are discovery summaries, not citable evidence: follow material NCT IDs with get_trial_details. Registry data is authoritative for current status/protocol, not automatically the preferred source for published outcome interpretation. Identical calls reuse the current DR run's record cache.",
  parameters: toParams(searchTrialsBodySchema),
};

const TOOL_GET_TRIAL_DETAILS: ToolSpec = {
  name: "get_trial_details",
  description:
    "Get the full saved record for one NCT trial, including protocol, design, declared outcomes, posted per-arm results/statistics, serious adverse events, and CT.gov-linked publications with PMID/DOI when available. Use linked publications to locate the peer-reviewed primary results paper. Always checks the shared DR run cache first, so Evaluator and Writer see the same registry evidence Researcher fetched. Use the citation tag shown in the result; do not cite a search-list summary.",
  parameters: toParams(getTrialBodySchema),
};

const TOOL_GET_DRUG_LABEL: ToolSpec = {
  name: "get_drug_label",
  description:
    "Resolve an ingredient/brand/product name to current FDA Structured Product Label candidates, or fetch one exact SPL set by setId (when setId is provided, it takes precedence and drugName is ignored). Multiple matches are never selected silently: inspect brand/application/product type/route and call again with the chosen setId. Only a unique or explicitly selected label becomes citable evidence. Use the selected SPL for current labeled uses, dosage, contraindications, warnings, and regulatory wording. Say individually FDA-approved only when its application context supports that wording; OTC monograph/unclassified SPL records are not product-specific approval evidence. A label is not an independent replication of the trials summarized in it.",
  parameters: toParams(getDrugLabelBodySchema),
};

const TOOL_GET_DRUG_SAFETY: ToolSpec = {
  name: "get_drug_safety",
  description:
    "Get a saved openFDA FAERS spontaneous-report signal summary for a drug: matching, serious, and death-outcome report-record counts plus top MedDRA reaction report counts. This is hypothesis-generating signal evidence only. It has no exposure denominator and cannot support incidence, prevalence, causality, comparative safety, or absence-of-risk claims. No indication filter is exposed because openFDA cannot safely bind the indication and target drug to the same drug entry. Identical calls reuse the current DR run cache.",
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
      "Read a selected scientific database record by source and exact returned ID. Saves the complete source response for this run. Without section it returns core sections plus an index of every section; read other sections by returned ID, all or raw, then cursor=nextCursor to continue without losing content. Cite only the returned evidence tag; inspect source-specific coverage limits.",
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
  description: "Tag a paper from another library into the research library. Instant operation; no data is copied.",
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
    "Execute multiple independent data/evidence tool calls in parallel. Each call runs independently, with no data passing between calls. Every call needs its own `tool` and `arguments` object, also when the same tool repeats. Never include batch_execute or manage_todo inside calls; put manage_todo next to batch_execute in the same reply. Max 20 calls total (network calls are automatically bounded to 10 in flight at a time).",
  parameters: toParams(batchExecuteParamsSchema),
};

const TOOL_MANAGE_TODO: ToolSpec = {
  name: "manage_todo",
  description:
    "Manage your task plan. Actions: 'plan' (create/replace full task list), 'check' (mark done with structured output), 'skip' (mark skipped with reason). You MUST create a plan before taking any other action. Check items as you complete them; when all items are done, you finish automatically.",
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
  TOOL_BATCH_EXECUTE,
  TOOL_MANAGE_TODO,
];

export const OUTLINE_TOOLS: ToolSpec[] = [
  TOOL_SEARCH_LIBRARY,
  TOOL_READ_PAPER,
  TOOL_GET_PAPER_DETAILS,
  TOOL_BATCH_EXECUTE,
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
  TOOL_BATCH_EXECUTE,
  TOOL_MANAGE_TODO,
];

/** Section, chapter-lead, and subsection writers do not produce todo outputs; omitting manage_todo
 *  lets them write fenced prose directly once evidence is gathered instead of spending extra turns on unused todos. */
export const WRITER_SECTION_TOOLS: ToolSpec[] = WRITER_TOOLS.filter((tool) => tool !== TOOL_MANAGE_TODO);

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

function enabledSearchSourceNames(): string[] | null {
  try {
    const enabled = getSettings()
      .onlineSearch.searchProviders.filter((p) => p.enabled && findSearchProvider(p.provider) != null)
      .map((p) => p.provider);
    return enabled.length > 0 ? enabled : null;
  } catch {
    return null;
  }
}

function withEnabledSearchSources(tool: ToolSpec, enabledSources: readonly string[] | null): ToolSpec {
  if (enabledSources == null || enabledSources.length === 0) return tool;
  const props = tool.parameters["properties"] as Record<string, unknown> | undefined;
  const sourcesProp = props?.["sources"] as Record<string, unknown> | undefined;
  const itemsProp = sourcesProp?.["items"] as Record<string, unknown> | undefined;
  if (props == null || sourcesProp == null || itemsProp == null) return tool;
  return {
    ...tool,
    parameters: {
      ...tool.parameters,
      properties: {
        ...props,
        sources: {
          ...sourcesProp,
          description: `Only search these enabled sources (default: all enabled sources: ${enabledSources.join(", ")}). Leave sources out to search all enabled sources.`,
          items: { ...itemsProp, enum: [...enabledSources] },
        },
      },
    },
  };
}

function withParamDescription(tool: ToolSpec, propName: string, description: string): ToolSpec {
  const props = tool.parameters["properties"] as Record<string, unknown> | undefined;
  const prop = props?.[propName] as Record<string, unknown> | undefined;
  if (props == null || prop == null) return tool;
  return {
    ...tool,
    parameters: {
      ...tool.parameters,
      properties: {
        ...props,
        [propName]: { ...prop, description },
      },
    },
  };
}

function adaptToolForAvailableSet(tool: ToolSpec, availableNames: ReadonlySet<string>): ToolSpec {
  const hasBatch = availableNames.has("batch_execute");
  const hasGetRefs = availableNames.has("get_references");
  const hasCorpusOverview = availableNames.has("get_corpus_overview");
  const hasIngest = availableNames.has("ingest_papers");

  if (tool.name === "search_online" && !hasBatch) {
    const adapted: ToolSpec = {
      ...tool,
      description: tool.description.replace(
        "For independent topics, use batch_execute with separate search_online calls.",
        "For independent topics, make separate search_online calls.",
      ),
    };
    return withParamDescription(
      adapted,
      "queries",
      "Search queries for ONE topic: reformulations, synonyms, multilingual variants (max 3). For independent topics, make separate search_online calls",
    );
  }

  if (tool.name === "ingest_papers" && !hasGetRefs) {
    const adapted: ToolSpec = {
      ...tool,
      description: tool.description.replace("search_online / get_references", "search_online"),
    };
    return withParamDescription(adapted, "candidateIds", "Candidate IDs from search_online (e.g. 'cand-1')");
  }

  if (tool.name === "read_paper" && !hasBatch) {
    return {
      ...tool,
      description: tool.description.replace(
        " For multiple papers, use batch_execute.",
        " Call read_paper separately for each paper.",
      ),
    };
  }

  if (tool.name === "get_paper_details" && (!hasCorpusOverview || !hasIngest)) {
    const sources: string[] = ["search_library results"];
    if (hasIngest) sources.push("ingest_papers output");
    if (hasCorpusOverview) sources.push("get_corpus_overview");
    const sourceList =
      sources.length === 1
        ? sources[0]
        : sources.length === 2
          ? `${sources[0]} or ${sources[1]}`
          : `${sources.slice(0, -1).join(", ")}, or ${sources[sources.length - 1]}`;
    return {
      ...tool,
      description: tool.description.replace(
        "The paperId comes from search_library results, ingest_papers output, or get_corpus_overview.",
        `The paperId comes from ${sourceList}.`,
      ),
    };
  }

  return tool;
}

/**
 * Resolve role tool specs against runtime capabilities. Exposes `sentenceFunctions` on
 * `search_library` only when a local discourse classifier is installed, narrows `search_online`
 * `sources` to enabled providers so agents never see options that would fail on every call,
 * aligns `search_library` / `get_corpus_overview` descriptions with the active `searchScope`,
 * and trims cross-tool references to tools not present in `tools` (e.g. `batch_execute`,
 * `get_references`, `get_corpus_overview` in Follow-Up).
 */
export function resolveTools(
  tools: readonly ToolSpec[],
  discourseAvailable = discourseModel() != null,
  enabledSearchSources: readonly string[] | null = enabledSearchSourceNames(),
  searchScope: LibraryScope = "all",
): ToolSpec[] {
  const availableNames = new Set(tools.map((t) => t.name));
  const searchTool = searchLibraryToolForScope(
    discourseAvailable,
    searchScope,
    availableNames.has("get_references"),
    availableNames.has("batch_execute"),
  );
  return tools.map((tool) => {
    if (tool.name === "search_library") return searchTool;
    if (tool.name === "get_corpus_overview" && searchScope !== "all") {
      return { ...tool, description: CORPUS_OVERVIEW_SCOPED_DESCRIPTION };
    }
    if (tool.name === "search_database") {
      return { ...tool, parameters: toParams(getLiveDatabaseSearchSchema()) };
    }
    if (tool.name === "get_database_record") {
      return { ...tool, parameters: toParams(getLiveDatabaseReadSchema()) };
    }
    const base = tool.name === "search_online" ? withEnabledSearchSources(tool, enabledSearchSources) : tool;
    return adaptToolForAvailableSet(base, availableNames);
  });
}
