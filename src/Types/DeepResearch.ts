import { z } from "zod";
import { queryFiltersSchema } from "@/Types/Query";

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

// ── Search Candidate (returned by search_online, get_references, find_similar) ──

export const searchCandidateSchema = z.object({
  candidateId: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  year: z.number().nullable(),
  journal: z.string().nullable(),
  abstract: z.string().nullable(),
  citationCount: z.number().nullable(),
  doi: z.string().nullable(),
  s2Id: z.string().optional(),
  impactFactor: z.number().nullable(),
  quartile: z.string().nullable(),
});
export type SearchCandidate = z.infer<typeof searchCandidateSchema>;

// ── Tool Parameter Schemas ──────────────────────────────────

export const searchOnlineParamsSchema = z.object({
  queries: z.array(z.string()).min(1).max(10),
  databases: z.array(z.string()).optional(),
  maxResultsPerQuery: z.number().int().positive().optional(),
  /** Optional filters: minYear, maxYear, minCitationCount, maxSciQuartile, etc. */
  filters: queryFiltersSchema.optional(),
});
export type SearchOnlineParams = z.infer<typeof searchOnlineParamsSchema>;

export const ingestPapersParamsSchema = z.object({
  candidateIds: z.array(z.string()).min(1).max(50),
});
export type IngestPapersParams = z.infer<typeof ingestPapersParamsSchema>;

export const getReferencesParamsSchema = z.object({
  paperId: z.string().min(1),
  direction: z.enum(["references", "citations"]),
  limit: z.number().int().positive().default(20),
});
export type GetReferencesParams = z.infer<typeof getReferencesParamsSchema>;

export const findSimilarParamsSchema = z.object({
  paperId: z.string().min(1),
  limit: z.number().int().positive().default(10),
});
export type FindSimilarParams = z.infer<typeof findSimilarParamsSchema>;

export const searchLibraryParamsSchema = z.object({
  query: z.string().min(1),
  paperIds: z.array(z.string()).optional(),
  topK: z.number().int().positive().default(10),
});
export type SearchLibraryParams = z.infer<typeof searchLibraryParamsSchema>;

export const readPaperParamsSchema = z.object({
  paperIds: z.array(z.string()).min(1),
  topK: z.number().int().positive().default(50),
  startPage: z.number().optional(),
  endPage: z.number().optional(),
});
export type ReadPaperParams = z.infer<typeof readPaperParamsSchema>;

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

// ── ask_user Tool ───────────────────────────────────────────

export const askUserParamsSchema = z.object({
  header: z.string().max(50),
  question: z.string().min(1),
  options: z
    .array(
      z.object({
        label: z.string(),
        description: z.string(),
      }),
    )
    .min(2)
    .max(4),
  multiSelect: z.boolean().optional().default(false),
});
export type AskUserParams = z.infer<typeof askUserParamsSchema>;

export const askUserResponseSchema = z.object({
  selectedOptions: z.array(z.string()),
  freeText: z.string().optional(),
});
export type AskUserResponse = z.infer<typeof askUserResponseSchema>;

// ── batch_execute Tool ──────────────────────────────────────

export const batchCallSchema = z.object({
  tool: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()),
});

export const batchExecuteParamsSchema = z.object({
  calls: z.array(batchCallSchema).min(1).max(10),
});
export type BatchExecuteParams = z.infer<typeof batchExecuteParamsSchema>;

export const batchResultItemSchema = z.object({
  tool: z.string(),
  result: z.string().optional(),
  error: z.string().optional(),
});
export type BatchResultItem = z.infer<typeof batchResultItemSchema>;
export type RemovePaperParams = z.infer<typeof removePaperParamsSchema>;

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
export const drAskUserSchema = z.object({
  interactionId: z.string(),
  agentId: z.string(),
  header: z.string(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string() })),
  multiSelect: z.boolean(),
});
