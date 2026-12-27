import { useCallback, useEffect, useState } from "react";
import { api } from "@/Lib/Api/Client";
import type { Feedback } from "@/Types/Feedback";

/**
 * A run's ratings (its answer or report, and its follow-up turns), loaded when the run opens, so a
 * reopened run shows how it was rated. `of(followUpId?)` is the rating of one result; `saved` puts a
 * just-submitted rating in place; `cleared` drops a regenerated result's rating.
 */
export function useFeedback(queryId: string | null) {
  const [items, setItems] = useState<Feedback[]>([]);

  useEffect(() => {
    setItems([]);
    if (queryId == null) return;
    const controller = new AbortController();
    api
      .listFeedback(queryId, controller.signal)
      .then(setItems)
      .catch((err: unknown) => {
        // Only the pressed state is lost; rating again still works.
        if (!controller.signal.aborted) console.debug("Feedback not loaded", err);
      });
    return () => controller.abort();
  }, [queryId]);

  const of = useCallback(
    (followUpId?: string | null) => items.find((item) => item.followUpId === (followUpId ?? null)) ?? null,
    [items],
  );
  const saved = useCallback((feedback: Feedback) => {
    setItems((current) => [...current.filter((item) => item.followUpId !== feedback.followUpId), feedback]);
  }, []);
  /** A regenerated result loses its rating, as on the backend; no argument: the run's answer and every turn. */
  const cleared = useCallback((followUpId?: string) => {
    setItems((current) => (followUpId == null ? [] : current.filter((item) => item.followUpId !== followUpId)));
  }, []);

  return { queryId, of, saved, cleared };
}

export type FeedbackState = ReturnType<typeof useFeedback>;
