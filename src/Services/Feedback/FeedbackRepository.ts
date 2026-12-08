import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/DB/Client";
import { feedback } from "@/DB/Schema";
import { feedbackRatingSchema, feedbackTagSchema, type Feedback, type FeedbackBody } from "@/Types/Feedback";

const storedTagsSchema = z.array(feedbackTagSchema);

/** The rated result's row ID: the follow-up's, else the query's (one rating per result). */
export function feedbackId(body: Pick<FeedbackBody, "queryId" | "followUpId">): string {
  return body.followUpId ?? body.queryId;
}

/** Store the rating, replacing an earlier one of the same result. */
export function saveFeedback(body: FeedbackBody, fileKey: string | null): Feedback {
  const id = feedbackId(body);
  const values = {
    id,
    queryId: body.queryId,
    followUpId: body.followUpId ?? null,
    rating: body.rating,
    tags: JSON.stringify(body.tags),
    comment: body.comment != null && body.comment.length > 0 ? body.comment : null,
    fileKey,
  };
  db.insert(feedback)
    .values(values)
    .onConflictDoUpdate({
      target: feedback.id,
      set: { ...values, updatedAt: sql`(datetime('now'))` },
    })
    .run();
  const saved = listFeedback(body.queryId).find((item) => (item.followUpId ?? item.queryId) === id);
  if (saved == null) throw new Error(`Feedback ${id} was not stored`);
  return saved;
}

/** A regenerated result's rating goes with the answer it rated; `id` is the result's (feedbackId). */
export function clearFeedback(id: string): void {
  db.delete(feedback).where(eq(feedback.id, id)).run();
}

/** Every rating of a run: its answer or report and its follow-up turns. */
export function listFeedback(queryId: string): Feedback[] {
  return db
    .select({
      queryId: feedback.queryId,
      followUpId: feedback.followUpId,
      rating: feedback.rating,
      tags: feedback.tags,
      comment: feedback.comment,
      fileKey: feedback.fileKey,
      updatedAt: feedback.updatedAt,
    })
    .from(feedback)
    .where(eq(feedback.queryId, queryId))
    .orderBy(asc(feedback.createdAt))
    .all()
    .map((row) => ({
      queryId: row.queryId,
      followUpId: row.followUpId,
      rating: feedbackRatingSchema.parse(row.rating),
      tags: storedTagsSchema.parse(JSON.parse(row.tags)),
      comment: row.comment,
      sent: row.fileKey != null,
      updatedAt: row.updatedAt,
    }));
}
