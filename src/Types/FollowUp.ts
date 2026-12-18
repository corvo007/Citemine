import { z } from "zod";
import { collapseRepeatedPaste } from "@/Types/InputNormalize";
import { sseEvidenceEventSchema } from "@/Types/Query";
import { domainReferenceSchema } from "@/Types/DomainReference";
import { paperMentionsSchema } from "@/Types/Library";

/** POST /api/queries/:id/followups — a follow-up question on a finished quick search or Deep Research run. */
export const followUpBodySchema = z
  .object({
    question: z.string().trim().min(1).max(4000).transform(collapseRepeatedPaste),
    /** Text the user selected in the answer or report and attached to the question. */
    quote: z.string().trim().min(1).max(8000).optional(),
    /** Papers the question cites with @; the turn reads them before it searches further. */
    mentions: paperMentionsSchema.default([]),
  })
  .strict();
export type FollowUpBody = z.infer<typeof followUpBodySchema>;

export const followUpStatusSchema = z.enum(["running", "done", "error", "cancelled"]);
export type FollowUpStatus = z.infer<typeof followUpStatusSchema>;

/** A paper passage a follow-up found, in the shape of a quick-search evidence item; `rank` is its number. */
export const followUpPassageSchema = sseEvidenceEventSchema.extend({ kind: z.literal("passage") });

/**
 * A registry, regulator or database record a follow-up found: its frozen snapshot as a report
 * reference, numbered `rank` in the thread. `contextId` is the record's canonical id (nct-…, fda-…,
 * db-…), the id the answer cites it by.
 */
export const followUpRecordSchema = z
  .object({
    kind: z.literal("record"),
    contextId: z.string(),
    rank: z.number().int().positive(),
    reference: domainReferenceSchema,
  })
  .refine((record) => record.reference.refNum === record.rank && record.reference.canonicalId === record.contextId, {
    message: "A follow-up record's reference must carry its thread number and canonical id",
  });

/** What a follow-up turn cites beyond the run's own evidence, as stored and as its `evidence` stream event. */
export const followUpEvidenceSchema = z.discriminatedUnion("kind", [followUpPassageSchema, followUpRecordSchema]);
export type FollowUpEvidence = z.infer<typeof followUpEvidenceSchema>;
export type FollowUpPassage = z.infer<typeof followUpPassageSchema>;
export type FollowUpRecord = z.infer<typeof followUpRecordSchema>;

/**
 * One turn of a run's follow-up thread. The answer cites passages and records with canonical ids
 * ([ctx-…], [nct-…], [fda-…], [db-…]), like a quick-search answer; a Deep Research thread also cites
 * the report's numbered references [n], including the records the report already cites.
 * `evidence` holds what this turn found and cited; each `rank` is its number in the thread.
 */
export const followUpSchema = z.object({
  id: z.string(),
  queryId: z.string(),
  seq: z.number().int().positive(),
  question: z.string(),
  quote: z.string().nullable(),
  mentions: paperMentionsSchema,
  answer: z.string(),
  evidence: z.array(followUpEvidenceSchema),
  status: followUpStatusSchema,
  error: z.string().nullable(),
  /** The failure's ApiError code (AUTH_ERROR: the provider rejected the key). */
  errorCode: z.string().nullable(),
  createdAt: z.string().nullable(),
  isRunning: z.boolean(),
});
export type FollowUp = z.infer<typeof followUpSchema>;
