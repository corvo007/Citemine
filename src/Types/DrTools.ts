/** Parameter schemas of the DR agents' tools (search, read, ask_user, batch_execute, manage_todo) and reviewer dispositions. */

import { z } from "zod";
import { queryFiltersSchema } from "@/Types/Query";
import { revisionDispositionSchema, type RevisionDisposition } from "@/Types/ReviewPlan";
import { searchSourceSchema, SEARCH_SOURCES_DESCRIPTION } from "@/Types/MCP";

// ── Tool Parameter Schemas ──────────────────────────────────

const QUERY_FILTER_KEYS = new Set(Object.keys(queryFiltersSchema.shape));

/**
 * Models occasionally place `queryFiltersSchema` fields (e.g. `minYear`, `excludePaperTypes`) at the
 * top level of `search_online` / `search_library` arguments instead of inside `filters`. Fold any
 * stray top-level filter keys into `filters` (preserving explicit `filters.*` keys on overlap) so
 * Zod does not silently strip them.
 */
function hoistTopLevelFilters(val: unknown): unknown {
  if (val == null || typeof val !== "object" || Array.isArray(val)) return val;
  const entries = Object.entries(val);
  const hoisted: Record<string, unknown> = {};
  let hasHoisted = false;
  for (const [key, value] of entries) {
    if (QUERY_FILTER_KEYS.has(key) && value !== undefined) {
      hoisted[key] = value;
      hasHoisted = true;
    }
  }
  if (!hasHoisted) return val;
  const rest: Record<string, unknown> = {};
  let existingFilters: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (QUERY_FILTER_KEYS.has(key)) continue;
    if (key === "filters" && value != null && typeof value === "object" && !Array.isArray(value)) {
      existingFilters = Object.fromEntries(Object.entries(value));
      continue;
    }
    rest[key] = value;
  }
  rest.filters = { ...hoisted, ...existingFilters };
  return rest;
}

const rawSearchOnlineParamsSchema = z.object({
  queries: z
    .array(z.string())
    .min(1)
    .max(3)
    .describe(
      "Search queries for ONE topic — reformulations, synonyms, multilingual variants (max 3). For independent topics, use batch_execute with separate search_online calls",
    ),
  maxResultsPerQuery: z.number().int().positive().optional().describe("Max candidates returned (default 40)"),
  sources: z.array(searchSourceSchema).optional().describe(SEARCH_SOURCES_DESCRIPTION),
  filters: queryFiltersSchema.optional().describe("Metadata filters to narrow results"),
});
export const searchOnlineParamsSchema = z.preprocess(hoistTopLevelFilters, rawSearchOnlineParamsSchema);
export type SearchOnlineParams = z.infer<typeof searchOnlineParamsSchema>;

export const ingestPapersParamsSchema = z.object({
  candidateIds: z
    .array(z.string())
    .min(1)
    .max(50)
    .describe("Candidate IDs from search_online / get_references (e.g. 'cand-1')"),
});
export type IngestPapersParams = z.infer<typeof ingestPapersParamsSchema>;

export const getReferencesParamsSchema = z.object({
  paperId: z.string().min(1).describe("Paper ID of an ingested paper"),
  direction: z
    .enum(["references", "citations"])
    .default("references")
    .describe("'references' = papers it cites; 'citations' = papers that cite it"),
  limit: z.number().int().positive().default(20).describe("Max results (default 20)"),
});
export type GetReferencesParams = z.infer<typeof getReferencesParamsSchema>;

const rawSearchLibraryBaseParamsSchema = z.object({
  query: z.string().min(1).describe("Natural language query to search the library"),
  paperIds: z.array(z.string()).optional().describe("Limit search to these specific papers"),
  topK: z.number().int().positive().optional().describe("Number of evidence chunks to return (default 5)"),
  filters: queryFiltersSchema.optional().describe("Metadata filters to narrow results"),
});
export const searchLibraryBaseParamsSchema = z.preprocess(hoistTopLevelFilters, rawSearchLibraryBaseParamsSchema);

/** Sentence functions that passed the E3 DR usability gate (docs/plans/2026-11-14-discourse-label-usage.md §8.12). */
export const drSearchSentenceFunctionSchema = z.enum(["LIMITATION", "GAP"]);

const rawSearchLibraryParamsSchema = rawSearchLibraryBaseParamsSchema.extend({
  sentenceFunctions: z
    .array(drSearchSentenceFunctionSchema)
    .min(1)
    .optional()
    .describe(
      "Keep only passages where the local sentence classifier labelled at least one sentence as LIMITATION (a weakness or boundary condition of that study) or GAP (an open field gap or unresolved bottleneck). Best used with LIMITATION (especially with paperIds) to inspect a study's own caveats, or with GAP to surface open bottlenecks while checking the paper's year against newer studies. Labels are classifier predictions on English full-text papers only and vary by field, so omit sentenceFunctions for broad searches or retry without it if empty.",
    ),
});
export const searchLibraryParamsSchema = z.preprocess(hoistTopLevelFilters, rawSearchLibraryParamsSchema);
export type SearchLibraryParams = z.infer<typeof searchLibraryParamsSchema>;

export const READ_PAPER_MAX_CHUNKS = 5;

export const readPaperParamsSchema = z
  .object({
    paperId: z.string().min(1).describe("Paper ID to read from"),
    start: z.number().int().min(0).describe("Start chunk index (0-based)"),
    end: z.number().int().min(0).describe("End chunk index (inclusive, max 5 chunks per call)"),
  })
  .refine((v) => v.end >= v.start, { message: "read_paper: end must be >= start" })
  .transform((v) => ({
    paperIds: [v.paperId],
    topK: 20,
    startChunk: v.start,
    endChunk: Math.min(v.end, v.start + READ_PAPER_MAX_CHUNKS - 1),
    requestedEnd: v.end,
  }));
export type ReadPaperParams = z.infer<typeof readPaperParamsSchema>;

export const getPaperDetailsParamsSchema = z.object({
  paperId: z.string().min(1).describe("Paper ID of an ingested paper"),
});
export type GetPaperDetailsParams = z.infer<typeof getPaperDetailsParamsSchema>;

export const addToLibraryParamsSchema = z.object({
  sourceWorkId: z.string().min(1).describe("Work ID of the paper to add to the current library"),
});
export type AddToLibraryParams = z.infer<typeof addToLibraryParamsSchema>;

export const removePaperParamsSchema = z.object({
  paperId: z.string().min(1).describe("Paper ID to remove from the library"),
  reason: z.string().min(1).describe("Why this paper is being removed (logged for audit)"),
});

// ── ask_user Tool ───────────────────────────────────────────

export const askUserParamsSchema = z.object({
  header: z.string().max(50).default("Question").describe("Short header for the question dialog"),
  question: z.string().min(1).describe("The question to ask the user"),
  options: z
    .array(
      z.union([
        z.object({
          label: z.string().describe("Option label shown to user"),
          description: z.string().optional().describe("Optional description for this option"),
        }),
        z.string().transform((s) => ({ label: s, description: undefined })),
      ]),
    )
    .min(2)
    .max(4)
    .describe("2-4 options for the user to choose from"),
  multiSelect: z.boolean().optional().default(false).describe("Allow selecting multiple options"),
});
export type AskUserParams = z.infer<typeof askUserParamsSchema>;

export const askUserResponseSchema = z.object({
  selectedOptions: z.array(z.string()),
  freeText: z.string().optional(),
});
export type AskUserResponse = z.infer<typeof askUserResponseSchema>;

/** POST /api/queries/:id/respond body */
export const respondBodySchema = z
  .object({
    interactionId: z.string().min(1),
    response: askUserResponseSchema,
  })
  .strict();
export type RespondBody = z.infer<typeof respondBodySchema>;

// ── Reviewer issues and revision dispositions ──────────────────
// Three independent axes: obligation decides whether an issue must be handled, impact describes
// what happens if it is not, and maxEditScope bounds how much text the revision may change.

export const reviewIssueSchema = z.object({
  obligation: z.enum(["required", "advisory"]),
  impact: z.enum(["critical", "major", "minor"]),
  maxEditScope: z.enum(["character", "sentence", "paragraph", "section", "multi_section"]).default("paragraph"),
  validationMode: z.enum(["direct", "validate_before_edit"]).default("validate_before_edit"),
  section: z.string().min(1),
  paragraphAnchor: z.string().optional(),
  affectedSections: z.array(z.string()).optional(),
  owner: z.string().optional(),
  outlineLevelConflict: z.boolean().optional(),
  problem: z.string().min(1),
  suggestedAction: z.string().min(1),
});
export type ReviewIssue = z.infer<typeof reviewIssueSchema>;

export const reviewDimensionOutputSchema = z.object({
  score: z.number().int().min(0).max(2),
  issues: z.array(reviewIssueSchema).default([]),
});

export { revisionDispositionSchema, type RevisionDisposition };

export const revisionDispositionsOutputSchema = z.object({
  dispositions: z.array(revisionDispositionSchema),
});

// ── batch_execute Tool ──────────────────────────────────────

export const batchCallSchema = z.object({
  tool: z.string().min(1).describe("Tool name to call"),
  arguments: z.record(z.string(), z.unknown()).describe("Tool arguments as key-value pairs"),
});

export const batchExecuteParamsSchema = z.object({
  calls: z.array(batchCallSchema).min(1).max(20).describe("List of tool calls to execute in parallel"),
});
export type BatchExecuteParams = z.infer<typeof batchExecuteParamsSchema>;

/** What the server checks of a batch up front: the list. Each call is checked on its own, so one
 *  malformed call does not discard the rest of the batch. */
export const batchEnvelopeSchema = z.object({
  calls: z.array(z.unknown()).min(1).max(20),
});

export const batchResultItemSchema = z.object({
  tool: z.string(),
  args: z.string().optional(),
  result: z.string().optional(),
  error: z.string().optional(),
});
export type BatchResultItem = z.infer<typeof batchResultItemSchema>;
export type RemovePaperParams = z.infer<typeof removePaperParamsSchema>;

// ── manage_todo Tool Schema ───────────────────────────────

/**
 * manage_todo params — flat object with optional fields per action.
 *
 * Using a single object instead of discriminatedUnion because:
 * - OpenAI requires tool params to be `type: "object"` (not `oneOf`)
 * - Gemini's OpenAPI 3.0 subset also doesn't support `oneOf`
 */
const rawManageTodoSchema = z.object({
  action: z
    .enum(["plan", "check", "skip"])
    .describe("'plan' = create todo list; 'check' = mark item done; 'skip' = skip item with reason"),
  items: z
    .array(
      z.object({
        id: z.coerce.string().describe("Unique item ID"),
        description: z.string().describe("What this item involves"),
        estimatedSteps: z.number().optional().describe("Estimated tool calls needed"),
      }),
    )
    .optional()
    .describe("Todo items to create (required for action='plan')"),
  itemId: z.coerce.string().optional().describe("Item ID to update (required for action='check' or 'skip')"),
  output: z.record(z.string(), z.unknown()).optional().describe("Structured output data (required for action='check')"),
  reason: z.string().optional().describe("Why this item is being skipped (required for action='skip')"),
});

/**
 * Preprocess to normalize MiMo/DeepSeek tool call quirks:
 * - "todos" key → "items" (MiMo uses wrong key name)
 * - "todos" as JSON string → parse to array (double-serialization)
 * - "items" as number on check → treat as "itemId" (confused key name)
 * - output: null/string → wrap to record
 */
export const manageTodoParamsSchema = z.preprocess((val) => {
  if (val == null || typeof val !== "object") return val;
  const raw = val as Record<string, unknown>;

  // "todos" → "items" key alias (MiMo sends "todos" instead of "items")
  if (raw.todos !== undefined && raw.items === undefined) {
    raw.items = raw.todos;
    delete raw.todos;
  }

  // Double-serialized items: string → parse
  if (typeof raw.items === "string") {
    try {
      raw.items = JSON.parse(raw.items);
    } catch {
      /* keep as-is, Zod will reject */
    }
  }

  // check action: "items": number → "itemId" (MiMo confuses key names)
  if (raw.action === "check" && typeof raw.items === "number" && raw.itemId === undefined) {
    raw.itemId = String(raw.items);
    delete raw.items;
  }

  // output: null → {} , string → {text: string}
  if (raw.output === null) {
    raw.output = {};
  } else if (typeof raw.output === "string") {
    raw.output = { text: raw.output };
  }

  return raw;
}, rawManageTodoSchema);
export type ManageTodoParams = z.infer<typeof manageTodoParamsSchema>;
