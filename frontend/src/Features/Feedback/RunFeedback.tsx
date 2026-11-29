import { FeedbackButtons } from "./FeedbackButtons";
import type { FeedbackState } from "./useFeedback";

/** The thumbs for a run's answer or report (no followUpId) or one follow-up turn, with its stored rating. */
export function RunFeedback({ feedback, followUpId }: { feedback: FeedbackState; followUpId?: string | null }) {
  if (feedback.queryId == null) return null;
  return (
    <FeedbackButtons
      queryId={feedback.queryId}
      {...(followUpId != null && { followUpId })}
      current={feedback.of(followUpId)}
      onSaved={feedback.saved}
    />
  );
}
