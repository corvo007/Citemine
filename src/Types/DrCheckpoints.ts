/** DR stage checkpoints: what a failed run stores after each completed stage so it can resume from there. */

import { z } from "zod";
import { queryFiltersSchema } from "@/Types/Query";
import { retrieveResultSchema } from "@/Types/Library";
import { databaseSourceSchema } from "@/Types/Database";
import {
  researchTaskSchema,
  researchStatusSchema,
  unverifiedClaimSchema,
  outlineSectionSchema,
  evaluationResultSchema,
  checkpointOutlineSchema,
} from "@/Types/DeepResearch";
import { reviewIssueSchema, revisionDispositionSchema } from "@/Types/DrTools";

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
