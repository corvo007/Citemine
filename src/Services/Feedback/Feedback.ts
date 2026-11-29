import { randomUUID } from "node:crypto";
import { BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import { queueRunFile } from "@/Lib/Telemetry/RunUpload";
import { installIdForFeedback } from "@/Lib/Telemetry/State";
import { track } from "@/Lib/Telemetry/Telemetry";
import { getQueryStatus } from "@/Services/Query/QueryRepository";
import { getFollowUp } from "@/Services/Query/FollowUp/FollowUpRepository";
import { followUpInFull, runInFull } from "@/Services/Telemetry/RunRecord";
import { saveFeedback } from "@/Services/Feedback/FeedbackRepository";
import type { Feedback, FeedbackBody } from "@/Types/Feedback";

/**
 * A user's rating of an answer, a Deep Research report or a follow-up turn. It is stored (the page shows
 * it again when the run is reopened) and sent as a feedback file to the run collector with the whole run:
 * answer or report, evidence passages, the Deep Research event log, and the thread for a follow-up. This
 * is the only way an answer, a report or passage text leaves the machine.
 *
 * Feedback does not depend on the telemetry switch: rating a result and pressing send is the user's own
 * choice to send it. The file carries this installation's ID, and the rated run's ID, which the run file
 * sent while telemetry was on (RunUpload.ts, with the pipeline trace) is filed under too.
 */
export function submitFeedback(body: FeedbackBody): Feedback {
  const query = getQueryStatus(body.queryId);
  if (query == null) throw new NotFoundError(`Run ${body.queryId} not found`);
  if (body.followUpId != null) {
    const turn = getFollowUp(body.followUpId);
    if (turn == null) throw new NotFoundError(`Follow-up ${body.followUpId} not found`);
    if (turn.queryId !== body.queryId) throw new BadRequestError("The follow-up belongs to another run");
  }

  const installId = installIdForFeedback();
  const target = body.followUpId != null ? "follow_up" : query.searchMode === "deep_research" ? "report" : "answer";
  const fileKey = queueRunFile({
    kind: "feedback",
    id: `${body.followUpId ?? body.queryId}-${randomUUID().slice(0, 8)}`,
    mode: "feedback",
    installId,
    body: {
      feedback: {
        queryId: body.queryId,
        followUpId: body.followUpId ?? null,
        target,
        rating: body.rating,
        tags: body.tags,
        comment: body.comment ?? null,
        submittedAt: new Date().toISOString(),
      },
      // The run file of the same run (sent while telemetry was on) is filed under this ID.
      runId: body.queryId,
      run: runInFull(body.queryId),
      ...(body.followUpId != null && { followUp: followUpInFull(body.followUpId) }),
    },
  });

  const saved = saveFeedback(body, fileKey);
  track("feedback_submitted", {
    query_id: body.queryId,
    follow_up_id: body.followUpId ?? null,
    mode: query.searchMode,
    target,
    rating: body.rating,
    tags: body.tags,
    has_comment: body.comment != null && body.comment.length > 0,
    feedback_file: fileKey,
  });
  return saved;
}
