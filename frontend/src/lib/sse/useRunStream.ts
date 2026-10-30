import { useCallback, useRef } from "react";

export type RunStreamSource = "run" | "reconnect";

interface FollowedStream {
  controller: AbortController;
  queryId: string | null;
  /** "run" for a stream that creates the run (the page moves to its URL once its id arrives). */
  source: RunStreamSource;
}

/**
 * The one stream a run page follows. Following a stream replaces the open one, and only the open
 * stream's events and failure reach the page, so a run the page left cannot write into the next.
 * A run cancelled before its id arrived keeps its stream until the id does, and is cancelled then.
 */
export function useRunStream(onFailure: (err: unknown) => void, cancelRun: (queryId: string) => Promise<unknown>) {
  const open = useRef<FollowedStream | null>(null);
  const cancelOnId = useRef(new Set<AbortController>());

  const owns = useCallback(
    (controller: AbortController) => open.current?.controller === controller && !controller.signal.aborted,
    [],
  );

  const stop = useCallback(() => {
    const current = open.current;
    open.current = null;
    if (current != null && !cancelOnId.current.has(current.controller)) current.controller.abort();
  }, []);

  const follow = useCallback(
    (source: RunStreamSource, queryId: string | null, connect: (controller: AbortController) => Promise<void>) => {
      stop();
      const controller = new AbortController();
      open.current = { controller, queryId, source };
      void connect(controller)
        .catch((err: unknown) => {
          if (owns(controller)) onFailure(err);
        })
        .finally(() => {
          cancelOnId.current.delete(controller);
          if (open.current?.controller === controller) open.current = null;
        });
      return controller;
    },
    [onFailure, owns, stop],
  );

  /**
   * Record the run id an event of this stream carries. False when the event is not the page's to
   * apply: its stream was replaced, or its run was cancelled before the id arrived (and is now).
   */
  const identify = useCallback(
    (controller: AbortController, queryId: string): boolean => {
      if (cancelOnId.current.delete(controller)) {
        controller.abort();
        void cancelRun(queryId).catch((err: unknown) => console.warn(`Cancelling ${queryId} failed`, err));
        return false;
      }
      if (!owns(controller) || open.current == null) return false;
      open.current.queryId = queryId;
      return true;
    },
    [cancelRun, owns],
  );

  /** Stop following the run and cancel it: now if its id is known, else once its id arrives. */
  const cancel = useCallback(
    (knownId: string | null): Promise<unknown> | null => {
      const current = open.current;
      const queryId = knownId ?? current?.queryId ?? null;
      if (queryId == null) {
        if (current != null) cancelOnId.current.add(current.controller);
        open.current = null;
        return null;
      }
      stop();
      return cancelRun(queryId);
    },
    [cancelRun, stop],
  );

  return { open, owns, stop, follow, identify, cancel };
}
