import { randomUUID } from "node:crypto";
import { ApiError, BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import { queueRunFile, sendsRunFiles } from "@/Lib/Telemetry/RunUpload";
import { toJson } from "@/Lib/Telemetry/Scrub";
import { peekTrace } from "@/Lib/Pipeline/Tracer";
import { track } from "@/Lib/Telemetry/Telemetry";
import { getQueryStatus } from "@/Services/Query/QueryRepository";
import { getFollowUp } from "@/Services/Query/FollowUp/FollowUpRepository";
import { followUpInFull, runInFull } from "@/Services/Telemetry/RunRecord";
import { saveFeedback } from "@/Services/Feedback/FeedbackRepository";
import { FEEDBACK_NOT_QUEUED, type Feedback, type FeedbackBody } from "@/Types/Feedback";

/**
 * A user's rating of an answer, a Deep Research report or a follow-up turn. It is stored (the page shows
 * it again when the run is reopened) and sent as a feedback file to the run collector with the whole run:
 * answer or report, evidence passages, the Deep Research event log, and the thread for a follow-up. This
 * is the only way an answer, a report or passage text leaves the machine.
 *
 * Feedback does not depend on the telemetry switch: rating a result and pressing send is the user's own
 * choice to send it. The file carries this installation's ID and the rated run's ID, which names the run
 * files sent while telemetry was on (Runs.ts, with the pipeline trace), one per execution: the rated one
 * is the last started before `submittedAt`, since regenerating a result clears its rating.
 */
export function submitFeedback(body: FeedbackBody): Feedback {
  const query = getQueryStatus(body.queryId);
  if (query == null) throw new NotFoundError(`Run ${body.queryId} not found`);
  if (body.followUpId != null) {
    const turn = getFollowUp(body.followUpId);
    if (turn == null) throw new NotFoundError(`Follow-up ${body.followUpId} not found`);
    if (turn.queryId !== body.queryId) throw new BadRequestError("The follow-up belongs to another run");
  }

  const target = body.followUpId != null ? "follow_up" : query.searchMode === "deep_research" ? "report" : "answer";
  const fileKey = queueRunFile({
    kind: "feedback",
    id: `${body.followUpId ?? body.queryId}-${randomUUID().slice(0, 8)}`,
    mode: "feedback",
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
      // Names the run's run files (sent while telemetry was on), with when each execution started.
      runId: body.queryId,
      run: runInFull(body.queryId),
      trace: toJson(peekTrace(body.queryId)),
      ...(body.followUpId != null && { followUp: followUpInFull(body.followUpId) }),
    },
  });

  // The user pressed send and expects it to go: a file that could not be queued is said, not stored as sent.
  if (fileKey == null && sendsRunFiles()) {
    throw new ApiError(500, "The feedback file could not be queued (over 8 MB, or not written)", FEEDBACK_NOT_QUEUED);
  }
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
