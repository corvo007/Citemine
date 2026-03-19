import { z } from "zod";

// ── Deep Research Config (loaded from presets/deep_research.json) ────

export const deepResearchConfigSchema = z.object({
  maxRounds: z.number().int().positive().default(2),
  maxStepsPerAgent: z.number().int().positive().default(15),
  maxCoordinatorSteps: z.number().int().positive().default(20),
  maxWriterSteps: z.number().int().positive().default(20),
  maxEvaluatorSteps: z.number().int().positive().default(15),
  maxParallelAgents: z.number().int().positive().default(3),
});
export type DeepResearchConfig = z.infer<typeof deepResearchConfigSchema>;

// ── Tool Parameter Schemas ──────────────────────────────────

export const searchPapersParamsSchema = z.object({
  queries: z.array(z.string()).min(1).max(10),
  databases: z.array(z.string()).optional(),
});
export type SearchPapersParams = z.infer<typeof searchPapersParamsSchema>;

export const retrieveParamsSchema = z.object({
  query: z.string().optional(),
  paperIds: z.array(z.string()).optional(),
  topK: z.number().int().positive().default(10),
  startPage: z.number().optional(),
  endPage: z.number().optional(),
});
export type RetrieveParams = z.infer<typeof retrieveParamsSchema>;

export const followCitationsParamsSchema = z.object({
  paperId: z.string().min(1),
  direction: z.enum(["references", "citations"]),
  limit: z.number().int().positive().default(10),
});
export type FollowCitationsParams = z.infer<typeof followCitationsParamsSchema>;

export const findSimilarParamsSchema = z.object({
  paperId: z.string().min(1),
  limit: z.number().int().positive().default(5),
});
export type FindSimilarParams = z.infer<typeof findSimilarParamsSchema>;

export const getPaperDetailsParamsSchema = z.object({
  paperId: z.string().min(1),
});
export type GetPaperDetailsParams = z.infer<typeof getPaperDetailsParamsSchema>;

export const addToLibraryParamsSchema = z.object({
  sourceWorkId: z.string().min(1),
});
export type AddToLibraryParams = z.infer<typeof addToLibraryParamsSchema>;

export const removePaperParamsSchema = z.object({
  paperId: z.string().min(1),
  reason: z.string().min(1),
});
export type RemovePaperParams = z.infer<typeof removePaperParamsSchema>;

// ── Tool Result Schemas ─────────────────────────────────────

export const paperMetadataSchema = z.object({
  paperId: z.string(),
  title: z.string(),
  journal: z.string(),
  year: z.number(),
  doi: z.string().nullable(),
  impactFactor: z.number().nullable(),
  quartile: z.string().nullable(),
  citationCount: z.number().nullable(),
  abstract: z.string().nullable(),
  fullTextAvailable: z.boolean(),
});
export type PaperMetadata = z.infer<typeof paperMetadataSchema>;

export const retrieveResultSchema = z.object({
  objectId: z.string(),
  chunkIndex: z.number(),
  content: z.string(),
  score: z.number(),
  paperTitle: z.string(),
  journal: z.string(),
  year: z.number(),
  doi: z.string().nullable(),
  impactFactor: z.number().nullable(),
  quartile: z.string().nullable(),
  chunkType: z.enum(["text", "table", "figure_caption", "abstract"]),
  pageNumber: z.number().nullable(),
  fullTextAvailable: z.boolean(),
});
export type RetrieveResult = z.infer<typeof retrieveResultSchema>;

export const corpusOverviewSchema = z.object({
  totalPapers: z.number(),
  fullText: z.number(),
  abstractOnly: z.number(),
  byJournalTier: z.record(z.string(), z.number()),
  byYear: z.record(z.string(), z.number()),
  topJournals: z.array(z.string()),
  recentSearchQueries: z.array(z.string()),
});
export type CorpusOverview = z.infer<typeof corpusOverviewSchema>;

// ── Agent Communication Schemas ─────────────────────────────

export const researchStatusSchema = z.object({
  subQuestion: z.string(),
  papersIngested: z.number(),
  keyPaperIds: z.array(z.string()),
  summary: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  openQuestions: z.array(z.string()),
});
export type ResearchStatus = z.infer<typeof researchStatusSchema>;

export const researchTaskSchema = z.object({
  subQuestion: z.string(),
  searchQueries: z.array(z.string()),
  preferredDatabases: z.array(z.string()).optional(),
  minQualityTier: z.number().optional(),
});
export type ResearchTask = z.infer<typeof researchTaskSchema>;

export const decompositionResultSchema = z.object({
  subQuestions: z.array(researchTaskSchema),
  overallStrategy: z.string(),
});
export type DecompositionResult = z.infer<typeof decompositionResultSchema>;

export const evaluationResultSchema = z.object({
  sufficient: z.boolean(),
  coverage: z.record(z.string(), z.enum(["adequate", "insufficient", "missing"])),
  gaps: z.array(
    z.object({
      subQuestion: z.string(),
      reason: z.string(),
    }),
  ),
  conflicts: z.array(
    z.object({
      claim: z.string(),
      supportingEvidence: z.array(z.string()),
      contradictingEvidence: z.array(z.string()),
    }),
  ),
  overallAssessment: z.string(),
});
export type EvaluationResult = z.infer<typeof evaluationResultSchema>;

// ── Agent Activity Log ──────────────────────────────────────

export const agentStepSchema = z.object({
  agentId: z.string(),
  stepIndex: z.number(),
  toolName: z.string(),
  toolInput: z.string(),
  toolOutputSummary: z.string(),
  timestamp: z.string(),
});
export type AgentStep = z.infer<typeof agentStepSchema>;

// ── SSE Event Data Schemas ──────────────────────────────────

export const drLibraryCreatedSchema = z.object({ libraryId: z.string(), displayName: z.string() });
export const drDecomposedSchema = z.object({ subQuestions: z.array(z.string()) });
export const drAgentStartSchema = z.object({ agentId: z.string(), subQuestion: z.string() });
export const drAgentToolSchema = z.object({ agentId: z.string(), tool: z.string(), detail: z.string() });
export const drAgentDoneSchema = z.object({ agentId: z.string(), papersIngested: z.number(), confidence: z.string() });
export const drEvaluationSchema = z.object({
  sufficient: z.boolean(),
  gaps: z.array(z.string()),
  conflictCount: z.number(),
});
export const drProgressSchema = z.object({
  phase: z.string(),
  round: z.number().optional(),
  agents: z.number().optional(),
  gaps: z.number().optional(),
});
