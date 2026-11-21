import { z } from "zod";
import { queryFiltersSchema } from "@/Types/Query";
import { searchSourceSchema, SEARCH_SOURCES_DESCRIPTION } from "@/Types/MCP";
import { retrieveResultSchema, type RetrieveResult } from "@/Types/Library";
import type { ClinicalTrialDetail, DrugIdentity, FdaAdverseEventSummary, FdaDrugLabel } from "@/Types/Domain";
import { databaseSourceSchema, type DatabaseEvidence, type DatabaseHandoff } from "@/Types/Database";
import type { DomainReference } from "@/Types/DomainReference";
import { RESEARCH_PLAN_CHECKPOINT } from "@/Types/ResearchPlan";
import { MAX_BOXES_PER_REPORT } from "@/Lib/Report/CalloutBoxes";

// ── Deep Research Config (child of RuntimeSettings.deepResearch, persisted in DB) ────

export const deepResearchConfigSchema = z.object({
  maxRounds: z.number().int().positive().default(2),
  maxStepsPerAgent: z.number().int().positive().default(23),
  maxCoordinatorSteps: z.number().int().positive().default(25),
  maxWriterSteps: z.number().int().positive().default(25),
  maxEvaluatorSteps: z.number().int().positive().default(30),
  maxReviewerSteps: z.number().int().positive().default(25),
  maxParallelAgents: z.number().int().positive().default(5),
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
  isRetracted: z.boolean(),
  paperType: z.string().nullable(),
  isOpenAccess: z.boolean(),
});
export type SearchCandidate = z.infer<typeof searchCandidateSchema>;

// ── Shared Enums ───────────────────────────────────────────

export const confidenceSchema = z.enum(["high", "medium", "low"]);

// ── Tool Parameter Schemas ──────────────────────────────────

export const searchOnlineParamsSchema = z.object({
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
export type SearchOnlineParams = z.infer<typeof searchOnlineParamsSchema>;

export const ingestPapersParamsSchema = z.object({
  candidateIds: z
    .array(z.string())
    .min(1)
    .max(50)
    .describe("Candidate IDs from search_online / get_references / find_similar (e.g. 'cand-1')"),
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

export const findSimilarParamsSchema = z.object({
  paperId: z.string().min(1).describe("Paper ID of an ingested paper"),
  limit: z.number().int().positive().default(10).describe("Max results (default 10)"),
});
export type FindSimilarParams = z.infer<typeof findSimilarParamsSchema>;

export const searchLibraryBaseParamsSchema = z.object({
  query: z.string().min(1).describe("Natural language query to search the library"),
  paperIds: z.array(z.string()).optional().describe("Limit search to these specific papers"),
  topK: z.number().int().positive().optional().describe("Number of evidence chunks to return (default 5)"),
  filters: queryFiltersSchema.optional().describe("Metadata filters to narrow results"),
});

/** Sentence functions that passed the E3 DR usability gate (docs/plans/2026-11-14-discourse-label-usage.md §8.12). */
export const drSearchSentenceFunctionSchema = z.enum(["LIMITATION", "GAP"]);

export const searchLibraryParamsSchema = searchLibraryBaseParamsSchema.extend({
  sentenceFunctions: z
    .array(drSearchSentenceFunctionSchema)
    .min(1)
    .optional()
    .describe(
      "Keep only passages where the local sentence classifier labelled at least one sentence as LIMITATION (a weakness or boundary condition of that study) or GAP (an open field gap or unresolved bottleneck). Best used with LIMITATION (especially with paperIds) to inspect a study's own caveats, or with GAP to surface open bottlenecks while checking the paper's year against newer studies. Labels are classifier predictions on English full-text papers only and vary by field, so omit sentenceFunctions for broad searches or retry without it if empty.",
    ),
});
export type SearchLibraryParams = z.infer<typeof searchLibraryParamsSchema>;

export const readPaperParamsSchema = z
  .object({
    paperId: z.string().min(1).describe("Paper ID to read from"),
    start: z.number().int().min(0).describe("Start chunk index (0-based)"),
    end: z.number().int().min(0).describe("End chunk index (inclusive, max 5 chunks per call)"),
  })
  .refine((v) => v.end >= v.start, { message: "read_paper: end must be >= start" })
  .refine((v) => v.end - v.start + 1 <= 5, {
    message: "read_paper: max 5 chunks per call (end - start + 1 ≤ 5). Use multiple calls or batch_execute for more.",
  })
  .transform((v) => ({
    paperIds: [v.paperId],
    topK: 20,
    startChunk: v.start,
    endChunk: v.end,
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
export const respondBodySchema = z.object({
  interactionId: z.string().min(1),
  response: askUserResponseSchema,
});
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

export const revisionDispositionSchema = z.object({
  issueId: z.string().min(1),
  status: z.enum(["accepted", "rejected", "unresolved"]),
  rationale: z.string().min(1),
  requiresEdit: z.boolean(),
  targetSections: z.array(z.string()).default([]),
});
export type RevisionDisposition = z.infer<typeof revisionDispositionSchema>;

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

// ── Role-specific todo output schemas (for Orchestrator handoff extraction) ──

/** Coordinator: one todo item per sub-question */
export const coordinatorTodoOutputSchema = z.object({
  subQuestion: z.string(),
  searchQueries: z.array(z.string()),
  preferredDatabases: z.array(z.string()).optional(),
  coverageDimensions: z.array(z.string()).optional(),
});

/** Structured finding with optional stance and study type */
const structuredFindingSchema = z.object({
  finding: z.string(),
  stance: z.enum(["supports", "contradicts", "neutral"]).optional(),
  studyType: z.string().optional(),
});
export type StructuredFinding = z.infer<typeof structuredFindingSchema>;

/** Researcher: one todo item per search direction */
export const researcherTodoOutputSchema = z.object({
  paperIds: z.array(z.string()),
  keyFindings: z.array(z.union([z.string().transform((s) => ({ finding: s })), structuredFindingSchema])),
  confidence: confidenceSchema,
  searchQueries: z.array(z.string()),
  gaps: z.array(z.string()),
});

/** Stable source identity for deterministic verification-task grouping. */
const pmidIdentifierSchema = z
  .union([
    z.string(),
    z
      .number()
      .int()
      .nonnegative()
      .transform((value) => String(value)),
  ])
  .pipe(z.string().trim().min(1));

export const verificationTargetSchema = z
  .object({
    entity: z.enum(["publication", "trial"]),
    /** Publication aliases. Include both when known so DOI- and PMID-led gaps coalesce. */
    doi: z.string().trim().min(1).optional(),
    pmid: pmidIdentifierSchema.optional(),
    /** Trial identity, or optional provenance link for a publication. */
    nctId: z.string().trim().min(1).optional(),
  })
  .superRefine((target, ctx) => {
    if (target.entity === "publication" && target.doi == null && target.pmid == null) {
      ctx.addIssue({ code: "custom", message: "Publication verification target requires doi or pmid" });
    }
    if (target.entity === "trial" && target.nctId == null) {
      ctx.addIssue({ code: "custom", message: "Trial verification target requires nctId" });
    }
  });
export type VerificationTarget = z.infer<typeof verificationTargetSchema>;

const mandatoryDisclosureSectionSchema = z.enum(["abstract", "discussion", "conclusion"]);
const mandatoryDisclosureSectionsSchema = z.array(mandatoryDisclosureSectionSchema).optional();
export type MandatoryDisclosureSection = z.infer<typeof mandatoryDisclosureSectionSchema>;
export type CanonicalMandatoryDisclosureSection = Exclude<MandatoryDisclosureSection, "conclusion">;

export function canonicalizeMandatoryDisclosureSections(
  sections: readonly unknown[] | undefined,
): CanonicalMandatoryDisclosureSection[] {
  const canonical = (sections ?? []).flatMap((section): CanonicalMandatoryDisclosureSection[] => {
    if (section === "abstract") return ["abstract"];
    if (section === "discussion" || section === "conclusion") return ["discussion"];
    return [];
  });
  return [...new Set(canonical)];
}

/** Preserve historical free-text context while removing only the obsolete dual-terminal alias. */
export function canonicalizeHistoricalMandatoryDisclosureSections(sections: readonly unknown[]): unknown[] {
  return [...new Set(sections.map((section) => (section === "conclusion" ? "discussion" : section)))];
}

/** A claim that still needs source verification before or during synthesis. */
export const unverifiedClaimSchema = z
  .object({
    claim: z.string(),
    verificationQuery: z.string().trim().min(1).optional(),
    reason: z.string().optional(),
    /** A material source gap that must trigger another research round. */
    blocking: z.boolean().optional(),
    /** Optional canonical source target; absent for open-ended/topic-level non-blocking gaps. */
    target: verificationTargetSchema.optional(),
    /** Concrete conclusions whose wording/confidence depends on this missing source. */
    affectedClaims: z.array(z.string().trim().min(1)).optional(),
    /** Main-conclusion gaps must remain visible beyond the local evidence paragraph. */
    materiality: z.enum(["main_conclusion", "section_only"]).optional(),
    /** High-salience report locations where the limitation must be carried forward. */
    mandatorySections: mandatoryDisclosureSectionsSchema,
  })
  .superRefine((claim, ctx) => {
    if (
      (claim.mandatorySections?.length ?? 0) > 0 &&
      (claim.blocking !== true || claim.materiality !== "main_conclusion")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["mandatorySections"],
        message: "mandatorySections are reserved for blocking main-conclusion source gaps",
      });
    }
    if (claim.blocking !== true) return;
    if (claim.verificationQuery == null) {
      ctx.addIssue({ code: "custom", message: "Blocking claim requires an exact verificationQuery" });
    }
    if (claim.target == null) {
      ctx.addIssue({ code: "custom", message: "Blocking claim requires a structured target" });
    }
  });
export type UnverifiedClaim = z.infer<typeof unverifiedClaimSchema>;

export const resolvedVerificationTargetSchema = z.object({
  target: verificationTargetSchema,
  /** Cite-ready corpus papers that resolve this exact target. */
  evidencePaperIds: z.array(z.string().trim().min(1)).min(1),
});
export type ResolvedVerificationTarget = z.infer<typeof resolvedVerificationTargetSchema>;

/** Evaluator: one todo item per sub-question (with Extended CoVe) */
export const evaluatorTodoOutputSchema = z.object({
  covered: z.boolean(),
  paperCount: z.number(),
  keyPaperIds: z
    .array(z.string())
    .optional()
    .transform((value) => value ?? []),
  missingAspects: z
    .array(z.string())
    .optional()
    .transform((value) => value ?? []),
  conflicts: z
    .array(
      z.object({
        claim: z.string(),
        papers: z
          .union([z.array(z.string()), z.string().transform((s) => [s])])
          .optional()
          .transform((v) => v ?? []),
      }),
    )
    .optional(),
  // Extended CoVe: claims verified by independent sources in the library
  // LLM may output string instead of array for corroboratingPaperIds — coerce to array
  verifiedClaims: z
    .array(
      z.object({
        claim: z.string(),
        corroboratingPaperIds: z
          .union([z.array(z.string()), z.string().transform((s) => [s])])
          .optional()
          .transform((v) => v ?? []),
      }),
    )
    .optional(),
  // Claims with no independent corroboration → next-round research tasks
  // LLM output is probabilistic — all fields optional to avoid parse failures blocking evaluation
  unverifiedClaims: z.array(unverifiedClaimSchema).optional(),
  resolvedVerificationTargets: z.array(resolvedVerificationTargetSchema).optional(),
});

// ── Writer Outline Schema ──────────────────────────────────

/** Diagram types the outline may assign to a section: flow, time order, two variables. */
export const FIGURE_PLAN_TYPES = ["flowchart", "timeline", "quadrantChart"] as const;
export const MAX_FIGURES_PER_REPORT = 3;
export const MAX_TABLES_PER_REPORT = 5;

export const outlineFigureSchema = z.object({
  type: z.enum(FIGURE_PLAN_TYPES),
  /** What the figure depicts, in one sentence; the section writer draws exactly this. */
  shows: z.string().min(1),
});

export const outlineSectionSchema = z.object({
  title: z.string(),
  direction: z.string(),
  /**
   * Stable narrative role. `application` is the legacy-compatible internal name for an
   * optional implications/frontiers section; it does not require clinical application.
   * The one terminal synthesis uses discussion.
   */
  role: z.enum(["introduction", "foundation", "analysis", "application", "discussion"]),
  /** Optional one-sentence description of the landscape or comparison table this section builds. */
  table: z.string().trim().min(1).optional(),
  /** Optional one-sentence description of the local conceptual primer, boundary note, or criteria box this section carries. */
  box: z.string().trim().min(1).optional(),
  /** Plain-language questions a newcomer can answer after this section, planned so its argument does not presuppose them. */
  teaches: z.array(z.string().trim().min(1)).optional(),
  /** Planned at outline time, where the report's structure is decided; the section writer draws it. */
  figure: outlineFigureSchema.optional(),
});

export const writerOutlineSchema = z
  .object({
    /** Four to nine is the evidence-dependent editorial target; twelve remains the ceiling for broad reviews. */
    sections: z.array(outlineSectionSchema).min(4).max(12),
  })
  .superRefine((outline, ctx) => {
    const planned = outline.sections.filter((section) => section.figure != null).length;
    if (planned > MAX_FIGURES_PER_REPORT) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: `At most ${MAX_FIGURES_PER_REPORT} sections may carry a figure; ${planned} were planned`,
      });
    }
    const plannedTables = outline.sections.filter((section) => section.table != null).length;
    if (plannedTables > MAX_TABLES_PER_REPORT) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: `At most ${MAX_TABLES_PER_REPORT} sections may carry a planned table; ${plannedTables} were planned`,
      });
    }
    const plannedBoxes = outline.sections.filter((section) => section.box != null).length;
    if (plannedBoxes > MAX_BOXES_PER_REPORT) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: `At most ${MAX_BOXES_PER_REPORT} sections may carry a planned callout box; ${plannedBoxes} were planned`,
      });
    }
    if (outline.sections[0]?.box != null) {
      ctx.addIssue({
        code: "custom",
        path: ["sections", 0, "box"],
        message: "The Introduction must not carry a callout box",
      });
    }
    const last = outline.sections.length - 1;
    if (outline.sections[0]?.role !== "introduction") {
      ctx.addIssue({ code: "custom", path: ["sections", 0, "role"], message: "First section must be introduction" });
    }
    if (outline.sections[last]?.role !== "discussion") {
      ctx.addIssue({
        code: "custom",
        path: ["sections", last, "role"],
        message: "Final section must be the single terminal discussion/synthesis section",
      });
    }
    for (let index = 0; index < last; index++) {
      const role = outline.sections[index]?.role;
      if (role === "discussion") {
        ctx.addIssue({
          code: "custom",
          path: ["sections", index, "role"],
          message: "discussion may appear only once, in the final terminal position",
        });
      }
    }
  });
export type WriterOutline = z.infer<typeof writerOutlineSchema>;
export type OutlineSection = z.infer<typeof outlineSectionSchema>;

/** Legacy-tolerant figure schema for historical checkpoints that may contain deprecated diagram types. */
const checkpointFigureSchema = z
  .object({
    type: z.enum([...FIGURE_PLAN_TYPES, "mindmap"] as const),
    shows: z.string().min(1),
  })
  .transform((fig): z.infer<typeof outlineFigureSchema> | undefined => {
    if (fig.type === "mindmap") return undefined;
    return fig as z.infer<typeof outlineFigureSchema>;
  });

const checkpointSectionSchema = z.object({
  title: z.string(),
  direction: z.string(),
  role: z.enum(["introduction", "foundation", "analysis", "application", "discussion"]),
  table: z.string().trim().min(1).optional(),
  box: z.string().trim().min(1).optional(),
  teaches: z.array(z.string().trim().min(1)).optional(),
  figure: checkpointFigureSchema.optional(),
});

export const checkpointOutlineSchema = z.object({
  sections: z.array(checkpointSectionSchema).min(4).max(12),
});

// ── Writer Handoff (Evaluator → Writer) ────────────────────
// Principle: structured for code control flow, free-text for LLM-to-LLM communication.

export interface ClinicalTrialHandoffItem {
  kind: "clinical_trial";
  nctId: string;
  title: string;
  acronym: string | null;
  phase: string | null;
  status: string | null;
  hasResults: boolean;
  linkedPublicationCount: number;
  linkedPublications?: Array<{
    pmid: string | null;
    doi: string | null;
    type: string | null;
    citation: string;
  }>;
}

export interface FdaLabelHandoffItem {
  kind: "fda_label";
  setId: string;
  brandNames: string[];
  genericNames: string[];
  applicationNumbers: string[];
  productTypes: string[];
  routes: string[];
  effectiveTime: string | null;
}

export interface FdaSafetyHandoffItem {
  kind: "fda_safety";
  canonicalId: string;
  drugName: string;
  queryScope: string;
  dateRange: { startDate: string | null; endDate: string | null };
  datasetLastUpdated: string | null;
  topReactionTerms: string[];
}

export type DomainEvidenceHandoffItem =
  | ClinicalTrialHandoffItem
  | FdaLabelHandoffItem
  | FdaSafetyHandoffItem
  | DatabaseHandoff;

export interface WriterHandoff {
  question: string;
  /** Raw free-text summaries from each research agent — passed directly, no parsing. */
  researchSummaries: string[];
  /** Raw free-text assessment from the evaluator — narrative structure, conflicts, coverage. */
  evaluatorAssessment: string;
  /** Corpus stats from code (not LLM output). */
  corpusOverview: {
    totalPapers: number;
    fullTextRate: number;
    yearRange: [number, number];
    topJournals: string[];
  };
  /** Compact discovery index for run-scoped domain snapshots. Full typed records stay in
   *  ToolContext.evidenceRegistry and are fetched by their source-specific tools before citation. */
  domainEvidence?: DomainEvidenceHandoffItem[];
  /** Key papers selected by the Evaluator. Kept compact to balance the salience of the NCT index. */
  keyPaperIds?: string[];
  /** Claim-to-paper assignments already cross-checked by the Evaluator. */
  verifiedClaims?: Array<{ claim: string; corroboratingPaperIds: string[] }>;
  /** Claims for which the Writer must adjudicate genuinely conflicting evidence. */
  conflicts?: Array<{ claim: string; papers: string[] }>;
  /** Unresolved source limitations, including non-blocking registry-only fallbacks. */
  unresolvedSourceClaims?: UnverifiedClaim[];
}

// ── DR evidence / report references ─────────────────────────

/** Paper chunks and mutable domain-database snapshots share one citation namespace at the
 *  Writer boundary, without polluting the persistent works corpus. */
export interface DrPaperEvidence {
  kind: "paper_chunk";
  canonicalId: string;
  result: RetrieveResult;
}

export interface DrClinicalTrialEvidence {
  kind: "clinical_trial";
  canonicalId: string;
  nctId: string;
  snapshot: ClinicalTrialDetail;
  /** Bounded frozen representation; the tool substitutes the current section's citation label. */
  formattedSnapshot: string;
  accessDate: string;
  url: string;
}

export interface DrFdaLabelEvidence {
  kind: "fda_label";
  canonicalId: string;
  setId: string;
  /** Present when the label was selected from a drug-name lookup in this run. */
  identity: DrugIdentity | null;
  snapshot: FdaDrugLabel;
  accessDate: string;
  /** Human-facing stable label view. */
  url: string;
  /** Exact openFDA API query, without secret api_key. */
  sourceUrl: string;
}

export interface DrFdaSafetyEvidence {
  kind: "fda_safety";
  canonicalId: string;
  snapshot: FdaAdverseEventSummary;
  accessDate: string;
  /** Exact reaction-count query, without secret api_key. */
  url: string;
}

export type DrDomainEvidence = DrClinicalTrialEvidence | DrFdaLabelEvidence | DrFdaSafetyEvidence | DatabaseEvidence;
export type DrEvidenceItem = DrPaperEvidence | DrDomainEvidence;

export interface DrPaperReportReference {
  kind: "paper";
  refNum: number;
  canonicalId: string;
  paperId: string;
  paperTitle: string;
  authors: string[];
  year: number;
  journal: string | null;
  doi: string | null;
  pmid?: string | null;
  quartile: string | null;
  content: string;
  pageNumber: number | null;
  chunkType: RetrieveResult["chunkType"];
  fulltextSource: string | null;
  pdfUrl: string | null;
}

/** A paper passage, or a registry, regulator or database record (`DomainReference`). */
export type DrReportReference = DrPaperReportReference | DomainReference;

// ── Agent Communication Schemas ─────────────────────────────

export const researchStatusSchema = z.object({
  subQuestion: z.string(),
  papersIngested: z.number(),
  summary: z.string(),
});
export type ResearchStatus = z.infer<typeof researchStatusSchema>;

export const researchTaskSchema = z.object({
  subQuestion: z.string(),
  searchQueries: z.array(z.string()),
  preferredDatabases: z.array(z.string()).optional(),
  /** Shown to the researcher, who passes it to its searches as filters.minSourceQuality. */
  minQualityTier: z
    .number()
    .optional()
    .describe("Lowest journal quality tier the evidence should come from: 1 top, 2 high, 3 medium, 4 low"),
  /** Verification-target IDs explicitly covered by this task during re-decomposition. */
  coversVerificationTargets: z.array(z.string()).optional(),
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
      verificationTargets: z.array(verificationTargetSchema).optional(),
    }),
  ),
  conflicts: z.array(
    z.object({
      claim: z.string(),
      papers: z.array(z.string()),
    }),
  ),
  overallAssessment: z.string(),
  // Key papers identified by Evaluator (for evidence handoff to Writer)
  keyPaperIds: z.array(z.string()).optional(),
  // Extended CoVe (Stage 3): claims verified by independent sources
  verifiedClaims: z
    .array(
      z.object({
        claim: z.string(),
        corroboratingPaperIds: z.array(z.string()),
      }),
    )
    .optional(),
  // Claims lacking independent corroboration → next-round research tasks
  unverifiedClaims: z.array(unverifiedClaimSchema).optional(),
  resolvedVerificationTargets: z.array(resolvedVerificationTargetSchema).optional(),
});
export type EvaluationResult = z.infer<typeof evaluationResultSchema>;

// ── Stage checkpoints (resume a failed run from its last completed stage) ──

const activityCount = z.number().int().nonnegative();

export const sourceActivityEntrySchema = z.object({
  source: z.union([databaseSourceSchema, z.enum(["clinicaltrials_gov", "fda_label", "faers"])]),
  searches: activityCount,
  emptySearches: activityCount,
  failedSearches: activityCount,
  reads: activityCount,
  emptyReads: activityCount,
  failedReads: activityCount,
});

export const paperSearchEntrySchema = z.object({
  provider: z.string(),
  searches: activityCount,
  emptySearches: activityCount,
  failedSearches: activityCount,
  lastError: z.string().optional(),
});

const checkpointBase = {
  libraryId: z.string().min(1),
  filters: queryFiltersSchema.optional(),
  round: z.number().int().nonnegative(),
  tasks: z.array(researchTaskSchema),
  evaluationDimensions: z.array(researchTaskSchema),
  statuses: z.array(researchStatusSchema),
  unresolvedClaims: z.array(unverifiedClaimSchema),
  /** Frozen registry, regulator and database records, restored with DomainEvidenceStore.restoreReportReferences. */
  domainEvidence: z.array(z.unknown()),
  sourceActivity: z.array(sourceActivityEntrySchema),
  paperSearches: z.array(paperSearchEntrySchema),
};

/** Papers a section writer was shown versus cited, for the reviewer's single-source check. */
export const sectionEvidenceCoverageSchema = z.object({
  shown: z.array(z.object({ paperId: z.string(), title: z.string() })),
  citedPaperIds: z.array(z.string()),
});
export type SectionEvidenceCoverage = z.infer<typeof sectionEvidenceCoverageSchema>;

/** A completed body section as the writing checkpoint stores it. */
export const writerDraftSectionSchema = z.object({
  title: z.string(),
  text: z.string(),
  role: outlineSectionSchema.shape.role.optional(),
  evidenceCoverage: sectionEvidenceCoverageSchema.optional(),
});
export type WriterDraftSection = z.infer<typeof writerDraftSectionSchema>;

export const reviewDimensionSchema = z.enum(["D1", "D2", "D3", "D4", "D5"]);
export type ReviewDimension = z.infer<typeof reviewDimensionSchema>;

const numberedReviewIssueSchema = reviewIssueSchema.extend({
  id: z.string(),
  dimension: reviewDimensionSchema,
});
export type NumberedReviewIssue = z.infer<typeof numberedReviewIssueSchema>;
export const writerReviewFeedbackSchema = z.object({
  feedbackText: z.string(),
  scores: z.object({ D1: z.number(), D2: z.number(), D3: z.number(), D4: z.number(), D5: z.number() }),
  issues: z.array(numberedReviewIssueSchema),
  criticalCount: z.number().int().nonnegative(),
});
export type WriterReviewFeedback = z.infer<typeof writerReviewFeedbackSchema>;

/** Completed outputs, retained together with the exact body and evidence they were produced from. */
export const writerProgressCheckpointSchema = z
  .object({
    abstract: z.string().optional(),
    draftAvailability: writerDraftSectionSchema.optional(),
    reviewFeedback: writerReviewFeedbackSchema.optional(),
    revisionState: z
      .object({
        nextPass: z.number().int().min(2),
        pendingIssues: z.array(numberedReviewIssueSchema),
        dispositions: z.array(revisionDispositionSchema),
      })
      .optional(),
    revisionComplete: z.literal(true).optional(),
    availability: writerDraftSectionSchema.optional(),
    finalAbstract: z.string().optional(),
    sectionHandoffNotes: z.array(z.string()).optional(),
    previousSectionHandoff: z.string().optional(),
  })
  .superRefine((progress, ctx) => {
    const invalid = [
      ["draftAvailability", progress.draftAvailability != null && progress.abstract == null],
      [
        "reviewFeedback",
        progress.reviewFeedback != null && (progress.abstract == null || progress.draftAvailability == null),
      ],
      ["revisionState", progress.revisionState != null && progress.reviewFeedback == null],
      ["revisionComplete", progress.revisionComplete === true && progress.reviewFeedback == null],
      ["availability", progress.availability != null && progress.revisionComplete !== true],
      ["finalAbstract", progress.finalAbstract != null && progress.availability == null],
    ] as const;
    for (const [field, missingDependency] of invalid) {
      if (missingDependency)
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: "Completed output is missing its prerequisite checkpoint",
        });
    }
  });
export type WriterProgressCheckpoint = z.infer<typeof writerProgressCheckpointSchema>;

/**
 * Stage checkpoints, newest wins. `research_in_progress` is written when a round's researchers start
 * (the plan or re-decomposition is settled) and after each of them finishes (`statuses` holds the
 * earlier rounds, `roundStatuses` this round so far), `writing` after each completed
 * body/review/revision/finalization operation. `paperEvidence` retains the paper registry, including
 * sources found in review but not yet cited. `progress` selects the remaining work.
 */
export const drCheckpointSchema = z.discriminatedUnion("stage", [
  z.object({
    stage: z.literal("research_in_progress"),
    ...checkpointBase,
    /** The briefing this round's researchers get, so the ones a resume runs get the same one. */
    coordinatorHandoff: z.string(),
    roundStatuses: z.array(z.object({ taskIndex: z.number().int().nonnegative(), status: researchStatusSchema })),
  }),
  z.object({ stage: z.literal("research_done"), ...checkpointBase }),
  z.object({ stage: z.literal("evaluation_done"), ...checkpointBase, evaluation: evaluationResultSchema }),
  z
    .object({
      stage: z.literal("writing"),
      ...checkpointBase,
      evaluation: evaluationResultSchema,
      outline: checkpointOutlineSchema,
      sections: z.array(writerDraftSectionSchema),
      paperEvidence: z.array(retrieveResultSchema),
      progress: writerProgressCheckpointSchema.optional(),
    })
    .superRefine((checkpoint, ctx) => {
      if (checkpoint.progress?.abstract != null && checkpoint.sections.length !== checkpoint.outline.sections.length) {
        ctx.addIssue({
          code: "custom",
          path: ["sections"],
          message: "Post-body outputs require the complete canonical body",
        });
      }
    }),
]);
export type DrCheckpoint = z.infer<typeof drCheckpointSchema>;
/** The stage-specific part of a checkpoint, without the fields the orchestrator fills in itself. */
export type DrCheckpointPayload = DrCheckpoint extends infer C
  ? C extends { stage: string }
    ? Omit<C, keyof typeof checkpointBase>
    : never
  : never;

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
export const drProgressPhaseSchema = z.enum([
  "coordinator_warmup",
  "researching",
  "re_decomposing",
  "evaluating",
  "writing",
  "writing_outline",
  "writing_sections",
  "writing_abstract",
  "reviewing",
  "revising",
]);

export const drEvaluationSchema = z.object({
  sufficient: z.boolean(),
  gaps: z.array(z.string()),
  conflictCount: z.number(),
});
export const drProgressSchema = z.object({
  phase: drProgressPhaseSchema,
  round: z.number().optional(),
  agents: z.number().optional(),
  gaps: z.number().optional(),
});
export const drAskUserSchema = z.object({
  interactionId: z.string(),
  agentId: z.string(),
  header: z.string(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
  isCheckpoint: z.boolean().optional(),
  multiSelect: z.boolean().optional(),
  checkpoint: z.literal(RESEARCH_PLAN_CHECKPOINT).optional(),
  subQuestions: z.array(z.string()).optional(),
});
