import { z } from "zod";
import { sseEvidenceEventSchema } from "@/Types/Query";

/** POST /api/queries/:id/followups — a follow-up question on a finished quick search or Deep Research run. */
export const followUpBodySchema = z.object({
  question: z.string().trim().min(1).max(4000),
  /** Text the user selected in the answer or report and attached to the question. */
  quote: z.string().trim().min(1).max(8000).optional(),
});
export type FollowUpBody = z.infer<typeof followUpBodySchema>;

export const followUpStatusSchema = z.enum(["running", "done", "error", "cancelled"]);
export type FollowUpStatus = z.infer<typeof followUpStatusSchema>;

/**
 * One turn of a run's follow-up thread. The answer cites passages with canonical [ctx-…] ids, like a
 * quick-search answer, and a Deep Research thread may also cite the report's numbered references [n].
 * `evidence` holds the passages this turn found and cited; each `rank` is its number in the thread.
 */
export const followUpSchema = z.object({
  id: z.string(),
  queryId: z.string(),
  seq: z.number().int().positive(),
  question: z.string(),
  quote: z.string().nullable(),
  answer: z.string(),
  evidence: z.array(sseEvidenceEventSchema),
  status: followUpStatusSchema,
  error: z.string().nullable(),
  createdAt: z.string().nullable(),
  isRunning: z.boolean(),
});
export type FollowUp = z.infer<typeof followUpSchema>;
