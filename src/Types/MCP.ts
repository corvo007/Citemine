import { z } from "zod";
import { queryFiltersSchema } from "@/Types/Query";

// ── MCP Tool Input Schemas ─────────────────────────────────
// Used by both MCP.ts (server.tool) and Routes (zValidator).
// Output types reuse PaperMetadata / RetrieveResult / CorpusOverview from Types/Library.ts.

// ── Discovery ──

export const mcpSearchOnlineSchema = z.object({
  queries: z.array(z.string()).min(1).max(10),
  maxResults: z.number().int().positive().optional(),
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

const paperIdentifierSchema = z
  .object({
    doi: z.string().trim().min(1).optional(),
    s2Id: z.string().trim().min(1).optional(),
    pmid: z.string().trim().min(1).optional(),
  })
  .refine((v) => v.doi != null || v.s2Id != null || v.pmid != null, {
    message: "At least one identifier (doi, s2Id, or pmid) is required",
  });

export const mcpIngestPapersSchema = z.object({
  papers: z.array(paperIdentifierSchema).min(1).max(3),
  libraryId: z.string().optional(),
});
export type McpIngestPapersInput = z.infer<typeof mcpIngestPapersSchema>;

// ── Retrieval ──

export const mcpSearchLibrarySchema = z.object({
  query: z.string().min(1),
  paperIds: z.array(z.string()).optional(),
  topK: z.number().int().positive().default(10),
  filters: queryFiltersSchema.optional(),
  libraryId: z.string().optional(),
});

export const mcpReadPaperSchema = z
  .object({
    paperId: z.string().min(1),
    startChunk: z.number().int().min(0),
    endChunk: z.number().int().min(0),
  })
  .refine((v) => v.endChunk >= v.startChunk && v.endChunk - v.startChunk + 1 <= 5, {
    message: "endChunk must be ≥ startChunk and the range must be ≤ 5 chunks",
  });

// ── Library Management ──

export const mcpCreateLibrarySchema = z.object({
  id: z
    .string()
    .regex(
      /^[a-z][a-z0-9-]*$/,
      "Library ID must start with a letter and contain only lowercase letters, digits, and hyphens",
    ),
  displayName: z.string().min(1),
  description: z.string().optional(),
});

export const mcpSwitchLibrarySchema = z.object({
  id: z.string().min(1),
});

export const mcpAddToLibrarySchema = z.object({
  paperId: z.string().min(1),
  libraryId: z.string().optional(),
});

export const mcpRemovePaperSchema = z.object({
  paperId: z.string().min(1),
  libraryId: z.string().optional(),
});
