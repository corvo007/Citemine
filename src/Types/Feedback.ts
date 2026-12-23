import { z } from "zod";

/** Why an answer, report or follow-up was rated down, or up. */
export const feedbackDownTagSchema = z.enum([
  "citation_unsupported",
  "missed_key_paper",
  "off_topic",
  "factual_error",
  "too_long",
  "wrong_language",
  "other",
]);
export const feedbackUpTagSchema = z.enum(["accurate", "reliable_citations", "saved_time", "other"]);
export const feedbackTagSchema = z.union([feedbackDownTagSchema, feedbackUpTagSchema]);
export type FeedbackTag = z.infer<typeof feedbackTagSchema>;

export const feedbackRatingSchema = z.enum(["up", "down"]);
export type FeedbackRating = z.infer<typeof feedbackRatingSchema>;

/**
 * POST /api/feedback — rate a run's answer or report (no followUpId) or one of its follow-up turns.
 * Rating again replaces the earlier rating. The tags must belong to the rating.
 */
export const feedbackBodySchema = z
  .object({
    queryId: z.string().min(1),
    followUpId: z.string().min(1).optional(),
    rating: feedbackRatingSchema,
    tags: z.array(feedbackTagSchema).max(10).default([]),
    comment: z.string().trim().max(4000).optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.tags.every(
        (tag) => (body.rating === "up" ? feedbackUpTagSchema : feedbackDownTagSchema).safeParse(tag).success,
      ),
    { message: "A tag does not belong to this rating", path: ["tags"] },
  );
export type FeedbackBody = z.infer<typeof feedbackBodySchema>;

/** A stored rating, as GET /api/feedback/:queryId lists it. */
export const feedbackSchema = z.object({
  queryId: z.string(),
  followUpId: z.string().nullable(),
  rating: feedbackRatingSchema,
  tags: z.array(feedbackTagSchema),
  comment: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type Feedback = z.infer<typeof feedbackSchema>;

/** POST /api/feedback's error code when a build that sends feedback could not queue the file. */
export const FEEDBACK_NOT_QUEUED = "FEEDBACK_NOT_QUEUED";
