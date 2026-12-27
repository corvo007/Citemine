import { z } from "zod";
import { filterableDiscourseFunctionSchema } from "@/Types/Discourse";
import { queryFiltersSchema } from "@/Types/Query";
import { libraryNameSchema, libraryTargetSchema } from "@/Types/Library";
import { createDynamicSchema } from "@/Types/DynamicSchema";
import {
  getLiveSearchProviderIds,
  getSchemaRegistryVersion,
  onProviderSchemaInvalidate,
} from "@/Types/ProviderSettings";

// ── MCP Tool Input Schemas ─────────────────────────────────
// Used by both MCP.ts (server.tool) and Routes (zValidator).
// Output types reuse PaperMetadata / RetrieveResult / CorpusOverview from Types/Library.ts.

// ── Discovery ──

export const searchSourceSchema: z.ZodType<string> = createDynamicSchema(
  getSchemaRegistryVersion,
  () => z.enum(getLiveSearchProviderIds()),
  onProviderSchemaInvalidate,
);

/** search_online's `sources`, for the MCP and Deep Research tools alike (checked by checkRequestedSources). */
export const SEARCH_SOURCES_DESCRIPTION =
  "Only search these sources (default: every source enabled in CiteMine's settings). A source not enabled there is rejected with the list of enabled ones. E.g. ['pubmed', 'arxiv']";

/**
 * search_online's candidates per call. Each carries its whole abstract: 153 candidates of the 11-01
 * searches averaged 2,400 characters (median 2,200, p90 3,000, max 9,400). The MCP result keeps under
 * 40,000 characters by listing the last ones without abstracts (MCP/Format SEARCH_RESULT_BUDGET);
 * resampling those sizes, 12 fit whole in 96% of calls (15 in 75%, 20 in 5%). 50 lines alone stay
 * near 15,000 characters.
 */
export const SEARCH_ONLINE_DEFAULT_RESULTS = 12;
export const SEARCH_ONLINE_MAX_RESULTS = 50;

export const mcpSearchOnlineSchema = z
  .object({
    queries: z.array(z.string()).min(1).max(3),
    maxResults: z.number().int().positive().max(SEARCH_ONLINE_MAX_RESULTS).default(SEARCH_ONLINE_DEFAULT_RESULTS),
    sources: z.array(searchSourceSchema).optional(),
    filters: queryFiltersSchema.strict().optional(),
  })
  .strict();
export type McpSearchOnlineInput = z.infer<typeof mcpSearchOnlineSchema>;

export const mcpGetReferencesSchema = z.object({
  paperId: z.string().min(1),
  direction: z.enum(["references", "citations"]).default("references"),
  limit: z.number().int().positive().max(100).default(20),
});

export const mcpIngestPapersSchema = z
  .object({
    candidateIds: z.array(z.string().min(1)).min(1).max(3),
    libraryId: libraryTargetSchema,
  })
  .strict();
export type McpIngestPapersInput = z.infer<typeof mcpIngestPapersSchema>;

// ── Retrieval ──

export const mcpSearchLibrarySchema = z
  .object({
    query: z.string().min(1),
    paperIds: z.array(z.string()).optional(),
    topK: z.number().int().positive().default(10),
    /** Passages from any one paper; two spreads a page across papers (11-07), a caller may ask for more. */
    maxPerPaper: z.number().int().positive().default(2),
    filters: queryFiltersSchema.strict().optional(),
    libraryId: z.string().optional(),
    /** Only passages in which the classifier labelled a sentence with one of these functions. */
    sentenceFunctions: z.array(filterableDiscourseFunctionSchema).min(1).optional(),
  })
  .strict();

export const mcpReadPaperSchema = z
  .object({
    paperId: z.string().min(1),
    startChunk: z.number().int().min(0),
    endChunk: z.number().int().min(0),
    libraryId: z.string().optional(),
  })
  .strict()
  .refine((v) => v.endChunk >= v.startChunk && v.endChunk - v.startChunk + 1 <= 5, {
    message: "endChunk must be ≥ startChunk and the range must be ≤ 5 chunks",
  });

// ── Library Management ──

export const mcpCreateLibrarySchema = z.object({
  displayName: libraryNameSchema,
  description: z.string().optional(),
});

export const mcpAddToLibrarySchema = z
  .object({
    paperId: z.string().min(1),
    libraryId: libraryTargetSchema,
  })
  .strict();

export const mcpRemovePaperSchema = z.object({
  paperId: z.string().min(1),
  libraryId: libraryTargetSchema,
});
