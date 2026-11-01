import { z } from "zod";
import { queryFiltersSchema } from "@/Types/Query";
import { libraryNameSchema, libraryTargetSchema } from "@/Types/Library";

// ── MCP Tool Input Schemas ─────────────────────────────────
// Used by both MCP.ts (server.tool) and Routes (zValidator).
// Output types reuse PaperMetadata / RetrieveResult / CorpusOverview from Types/Library.ts.

// ── Discovery ──

export const searchSourceSchema = z.enum([
  "semantic_scholar",
  "semantic_scholar_internal",
  "crossref",
  "openalex",
  "arxiv",
  "pubmed",
  "biorxiv",
  "core",
]);

export const mcpSearchOnlineSchema = z.object({
  queries: z.array(z.string()).min(1).max(3),
  // Each candidate carries its full abstract; 40 of them overflowed an MCP client's display limit (11-01 black-box test).
  maxResults: z.number().int().positive().default(15),
  sources: z.array(searchSourceSchema).optional(),
  filters: queryFiltersSchema.optional(),
});
export type McpSearchOnlineInput = z.infer<typeof mcpSearchOnlineSchema>;

export const mcpGetReferencesSchema = z.object({
  paperId: z.string().min(1),
  direction: z.enum(["references", "citations"]).default("references"),
  limit: z.number().int().positive().max(100).default(20),
});

export const mcpFindSimilarSchema = z.object({
  paperId: z.string().min(1),
  limit: z.number().int().positive().max(100).default(10),
});

export const mcpIngestPapersSchema = z.object({
  candidateIds: z.array(z.string().min(1)).min(1).max(3),
  libraryId: libraryTargetSchema,
});
export type McpIngestPapersInput = z.infer<typeof mcpIngestPapersSchema>;

// ── Retrieval ──

export const mcpSearchLibrarySchema = z.object({
  query: z.string().min(1),
  paperIds: z.array(z.string()).optional(),
  topK: z.number().int().positive().default(10),
  maxPerPaper: z.number().int().positive().optional(),
  filters: queryFiltersSchema.optional(),
  libraryId: z.string().optional(),
});

export const mcpReadPaperSchema = z
  .object({
    paperId: z.string().min(1),
    startChunk: z.number().int().min(0),
    endChunk: z.number().int().min(0),
    libraryId: z.string().optional(),
  })
  .refine((v) => v.endChunk >= v.startChunk && v.endChunk - v.startChunk + 1 <= 5, {
    message: "endChunk must be ≥ startChunk and the range must be ≤ 5 chunks",
  });

// ── Library Management ──

export const mcpCreateLibrarySchema = z.object({
  displayName: libraryNameSchema,
  description: z.string().optional(),
});

export const mcpAddToLibrarySchema = z.object({
  paperId: z.string().min(1),
  libraryId: libraryTargetSchema,
});

export const mcpRemovePaperSchema = z.object({
  paperId: z.string().min(1),
  libraryId: libraryTargetSchema,
});
