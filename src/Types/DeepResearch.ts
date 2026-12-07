import { z } from "zod";
import { retrieveResultSchema, type RetrieveResult } from "@/Types/Library";
import {
  clinicalTrialDetailSchema,
  drugIdentitySchema,
  fdaAdverseEventSummarySchema,
  fdaDrugLabelSchema,
} from "@/Types/Domain";
import { databaseEvidenceSchema, type DatabaseEvidence, type DatabaseHandoff } from "@/Types/Database";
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
  /** Matches the Coordinator's 3-8 sub-question decomposition so broad topics complete in one wave. */
  maxParallelAgents: z.number().int().positive().default(8),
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

const mandatoryDisclosureSectionSchema = z.enum(["abstract", "discussion"]);
const mandatoryDisclosureSectionsSchema = z.array(mandatoryDisclosureSectionSchema).optional();
export type MandatoryDisclosureSection = z.infer<typeof mandatoryDisclosureSectionSchema>;

export function uniqueMandatorySections(
  sections: readonly MandatoryDisclosureSection[] | undefined,
): MandatoryDisclosureSection[] {
  return [...new Set(sections ?? [])];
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

export const outlineSubsectionSchema = z.object({
  title: z.string().trim().min(1),
  direction: z.string().trim().min(1),
  words: z.number().int().min(250),
  anchorPaperIds: z.array(z.string().trim().min(1)).max(3).optional(),
  table: z.string().trim().min(1).optional(),
  figure: outlineFigureSchema.optional(),
});
export type OutlineSubsection = z.infer<typeof outlineSubsectionSchema>;

export const outlineSectionSchema = z.object({
  title: z.string().trim().min(1),
  direction: z.string().trim().min(1),
  words: z.number().int().min(400),
  anchorPaperIds: z.array(z.string().trim().min(1)).max(3).optional(),
  subsections: z.array(outlineSubsectionSchema).min(2).max(6).optional(),
  /** Optional one-sentence description of the landscape or comparison table this section builds. */
  table: z.string().trim().min(1).optional(),
  /** Planned at outline time, where the report's structure is decided; the section writer draws it. */
  figure: outlineFigureSchema.optional(),
});

export const writerOutlineSchema = z
  .object({
    thesis: z.string().trim().min(1),
    axis: z.string().trim().min(1),
    orderRationale: z.string().trim().min(1),
    sections: z.array(outlineSectionSchema).min(3).max(9),
  })
  .superRefine((outline, ctx) => {
    const last = outline.sections.length - 1;
    if ((outline.sections[0]?.subsections?.length ?? 0) > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["sections", 0, "subsections"],
        message: "The opening section (sections[0]) must not have subsections",
      });
    }
    if ((outline.sections[last]?.subsections?.length ?? 0) > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["sections", last, "subsections"],
        message: "The closing section (sections[last]) must not have subsections",
      });
    }

    let plannedTables = 0;
    let plannedFigures = 0;
    outline.sections.forEach((section, index) => {
      const hasSubsections = section.subsections != null && section.subsections.length > 0;
      if (hasSubsections) {
        if (section.table != null) {
          ctx.addIssue({
            code: "custom",
            path: ["sections", index, "table"],
            message: `Section "${section.title}" has subsections; assign planned tables to a specific subsection instead of the parent section`,
          });
        }
        if (section.figure != null) {
          ctx.addIssue({
            code: "custom",
            path: ["sections", index, "figure"],
            message: `Section "${section.title}" has subsections; assign planned figures to a specific subsection instead of the parent section`,
          });
        }
        for (const sub of section.subsections ?? []) {
          if (sub.table != null) plannedTables++;
          if (sub.figure != null) plannedFigures++;
        }
      } else {
        if (section.table != null) plannedTables++;
        if (section.figure != null) plannedFigures++;
      }
    });

    if (plannedTables > MAX_TABLES_PER_REPORT) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: `At most ${MAX_TABLES_PER_REPORT} tables may be planned across all sections and subsections; ${plannedTables} were planned`,
      });
    }
    if (plannedFigures > MAX_FIGURES_PER_REPORT) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: `At most ${MAX_FIGURES_PER_REPORT} figures may be planned across all sections and subsections; ${plannedFigures} were planned`,
      });
    }
  });
export type WriterOutline = z.infer<typeof writerOutlineSchema>;
export type OutlineSection = z.infer<typeof outlineSectionSchema>;

/** Reject hallucinated anchorPaperIds that do not exist in the run's available corpus. */
export function validateOutlineAnchorPaperIds(
  outline: Pick<WriterOutline, "sections">,
  validPaperIds: ReadonlySet<string>,
): string | null {
  const invalid: string[] = [];
  for (const section of outline.sections) {
    for (const id of section.anchorPaperIds ?? []) {
      if (!validPaperIds.has(id)) invalid.push(`${section.title}: ${id}`);
    }
    for (const sub of section.subsections ?? []) {
      for (const id of sub.anchorPaperIds ?? []) {
        if (!validPaperIds.has(id)) invalid.push(`${section.title} > ${sub.title}: ${id}`);
      }
    }
  }
  if (invalid.length === 0) return null;
  return `Invalid anchorPaperIds not found in corpus: ${invalid.slice(0, 6).join(", ")}`;
}

// ── Legacy Writer Outline Schema (historical checkpoints & crash-event replay only) ──

export const legacyOutlineRoleSchema = z.enum(["introduction", "foundation", "analysis", "application", "discussion"]);

export const legacyOutlineSectionSchema = z.object({
  title: z.string(),
  direction: z.string(),
  role: legacyOutlineRoleSchema,
  words: z.number().int().positive().optional(),
  anchorPaperIds: z.array(z.string().trim().min(1)).max(3).optional(),
  subsections: z.array(outlineSubsectionSchema).min(2).max(6).optional(),
  table: z.string().trim().min(1).optional(),
  box: z.string().trim().min(1).optional(),
  teaches: z.array(z.string().trim().min(1)).optional(),
  figure: outlineFigureSchema.optional(),
});

export const legacyWriterOutlineSchema = z
  .object({
    sections: z.array(legacyOutlineSectionSchema).min(4).max(12),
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
      if (outline.sections[index]?.role === "discussion") {
        ctx.addIssue({
          code: "custom",
          path: ["sections", index, "role"],
          message: "discussion may appear only once, in the final terminal position",
        });
      }
    }
  });
export type LegacyWriterOutline = z.infer<typeof legacyWriterOutlineSchema>;

export const persistedWriterOutlineSchema = z.union([writerOutlineSchema, legacyWriterOutlineSchema]);
export type PersistedWriterOutline = z.infer<typeof persistedWriterOutlineSchema>;
export type PersistedOutlineSection = PersistedWriterOutline["sections"][number];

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
  /** Coordinator's landscape scouting summary, passed into Outline planning. */
  coordinatorHandoff?: string;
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
export const drPaperEvidenceSchema = z.object({
  kind: z.literal("paper_chunk"),
  canonicalId: z.string(),
  result: retrieveResultSchema,
});
export type DrPaperEvidence = z.infer<typeof drPaperEvidenceSchema>;

export const drClinicalTrialEvidenceSchema = z.object({
  kind: z.literal("clinical_trial"),
  canonicalId: z.string(),
  nctId: z.string(),
  snapshot: clinicalTrialDetailSchema,
  /** Bounded frozen representation; the tool substitutes the current section's citation label. */
  formattedSnapshot: z.string(),
  accessDate: z.string(),
  url: z.string(),
});
export type DrClinicalTrialEvidence = z.infer<typeof drClinicalTrialEvidenceSchema>;

export const drFdaLabelEvidenceSchema = z.object({
  kind: z.literal("fda_label"),
  canonicalId: z.string(),
  setId: z.string(),
  /** Present when the label was selected from a drug-name lookup in this run. */
  identity: drugIdentitySchema.nullable(),
  snapshot: fdaDrugLabelSchema,
  accessDate: z.string(),
  /** Human-facing stable label view. */
  url: z.string(),
  /** Exact openFDA API query, without secret api_key. */
  sourceUrl: z.string(),
});
export type DrFdaLabelEvidence = z.infer<typeof drFdaLabelEvidenceSchema>;

export const drFdaSafetyEvidenceSchema = z.object({
  kind: z.literal("fda_safety"),
  canonicalId: z.string(),
  snapshot: fdaAdverseEventSummarySchema,
  accessDate: z.string(),
  /** Exact reaction-count query, without secret api_key. */
  url: z.string(),
});
export type DrFdaSafetyEvidence = z.infer<typeof drFdaSafetyEvidenceSchema>;

export type DrDomainEvidence = DrClinicalTrialEvidence | DrFdaLabelEvidence | DrFdaSafetyEvidence | DatabaseEvidence;
export type DrEvidenceItem = DrPaperEvidence | DrDomainEvidence;

/** A paper passage as the report's facts show it: what the page reads of each passage the run used. */
export const drEvidencePassageSchema = z.object({
  objectId: z.string(),
  paperId: z.string(),
  paperTitle: z.string(),
  authors: z.array(z.string()),
  journal: z.string(),
  doi: z.string().nullable(),
  quartile: z.string().nullable(),
  year: z.number(),
  content: z.string(),
});
export type DrEvidencePassage = z.infer<typeof drEvidencePassageSchema>;

/**
 * One row of a run's evidence store (`dr_run_evidence`): an evidence item without the provider's raw
 * payload, or, for runs recorded before 11-23, a passage known only from the report's facts.
 */
export const drStoredEvidenceSchema = z.discriminatedUnion("kind", [
  drPaperEvidenceSchema,
  drClinicalTrialEvidenceSchema,
  drFdaLabelEvidenceSchema,
  drFdaSafetyEvidenceSchema,
  databaseEvidenceSchema,
  z.object({ kind: z.literal("paper_passage"), canonicalId: z.string(), passage: drEvidencePassageSchema }),
]);
export type DrStoredEvidence = z.infer<typeof drStoredEvidenceSchema>;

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
