import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api/client";
import { isAbortLike, readError } from "@/lib/errors";
import type { UiMessage } from "@/lib/i18n/message";
import { reconnectZoteroTask, streamZoteroTask, type SseHandlers, type ZoteroTaskRequest } from "@/lib/sse/stream";
import type { ZoteroStatus } from "@/types/api";
import { orderCollections, type OrderedCollection } from "./collections";
import { initialZoteroTaskState, lostZoteroTask, reduceZoteroTaskEvent, type ZoteroTaskState } from "./task";

export interface ZoteroTaskControls {
  state: ZoteroTaskState;
  start: (request: ZoteroTaskRequest) => void;
  /** Ask the task to stop; it reports when it has (with what it did by then). */
  cancel: () => void;
  /** Forget a finished task's report. */
  dismiss: () => void;
}

/**
 * One Zotero background task followed by a page. The task runs on the backend whether or not a page
 * watches it: with a `storageKey`, its id is remembered while it runs and followed again when the page
 * mounts (as uploads are), so leaving or reloading the page only stops watching.
 */
export function useZoteroTask(storageKey?: string, onSettled?: (state: ZoteroTaskState) => void): ZoteroTaskControls {
  const [state, setState] = useState(initialZoteroTaskState);
  const followed = useRef<AbortController | null>(null);
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  }, [onSettled]);

  const follow = useCallback((connect: (handlers: SseHandlers) => Promise<void>, onLost: (error: unknown) => void) => {
    followed.current?.abort();
    const controller = new AbortController();
    followed.current = controller;
    const owns = () => followed.current === controller;
    void connect({
      signal: controller.signal,
      onEvent: (event) => {
        if (owns()) setState((current) => reduceZoteroTaskEvent(current, event));
      },
    })
      .catch((error: unknown) => {
        if (!isAbortLike(error) && owns()) onLost(error);
      })
      .finally(() => {
        if (owns()) followed.current = null;
      });
  }, []);

  const start = useCallback(
    (request: ZoteroTaskRequest) => {
      setState({ ...initialZoteroTaskState, action: request.action, running: true });
      follow(
        (handlers) => streamZoteroTask(request, handlers),
        (error) => setState((current) => lostZoteroTask(current, readError(error))),
      );
    },
    [follow],
  );

  // Remember the running task's id; forget it once it has ended, not when this page only lost it.
  useEffect(() => {
    if (storageKey == null) return;
    if (state.taskId != null && !state.done) localStorage.setItem(storageKey, state.taskId);
    else if (state.done && !state.lost) localStorage.removeItem(storageKey);
  }, [state.done, state.lost, state.taskId, storageKey]);

  // Follow a task this page started before it was left or reloaded.
  useEffect(() => {
    if (storageKey == null) return;
    const taskId = localStorage.getItem(storageKey);
    if (taskId == null) return;
    setState({ ...initialZoteroTaskState, taskId, running: true, resumed: true });
    follow(
      (handlers) => reconnectZoteroTask(taskId, handlers),
      (error) => {
        // The backend forgets a finished task after a while: then there is nothing left to show.
        if (error instanceof ApiError && error.status === 404) {
          localStorage.removeItem(storageKey);
          setState(initialZoteroTaskState);
        } else setState((current) => lostZoteroTask(current, readError(error)));
      },
    );
  }, [follow, storageKey]);

  useEffect(() => () => followed.current?.abort(), []);

  // Only the transition to done matters, with the state the task ended in.
  useEffect(() => {
    if (state.done) settled.current?.(state);
  }, [state.done]);

  const taskId = state.taskId;
  const cancel = useCallback(() => {
    if (taskId == null) return;
    setState((current) => ({ ...current, cancelRequested: true, cancelError: null }));
    // A task that is no longer followed will not say it stopped; once the cancel is accepted it has.
    const settleUnfollowed = () => {
      if (followed.current == null) setState((current) => ({ ...current, running: false, done: true }));
    };
    api.cancelZoteroTask(taskId).then(settleUnfollowed, (error: unknown) => {
      // 404: the task had already ended; its result and `done` come on the stream.
      if (error instanceof ApiError && error.status === 404) settleUnfollowed();
      else setState((current) => ({ ...current, cancelRequested: false, cancelError: readError(error) }));
    });
  }, [taskId]);

  const dismiss = useCallback(() => setState(initialZoteroTaskState), []);

  return { state, start, cancel, dismiss };
}

export interface ZoteroStatusView {
  status: ZoteroStatus | null;
  checking: boolean;
  error: UiMessage | null;
  refresh: () => void;
}

/** Whether Zotero (its local API) and the Debug Bridge answer, as saved in Settings → Zotero. */
export function useZoteroStatus(enabled = true): ZoteroStatusView {
  const [status, setStatus] = useState<ZoteroStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const refresh = useCallback(() => {
    setChecking(true);
    setError(null);
    api
      .zoteroStatus()
      .then(setStatus, (err: unknown) => {
        setStatus(null);
        setError(readError(err));
      })
      .finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    if (enabled) refresh();
  }, [enabled, refresh]);
  return { status, checking, error, refresh };
}

export interface ZoteroCollectionsView {
  collections: OrderedCollection[];
  loading: boolean;
  error: UiMessage | null;
}

/** The Zotero collection tree, read when `enabled` turns on (Zotero answering). */
export function useZoteroCollections(enabled: boolean): ZoteroCollectionsView {
  const [collections, setCollections] = useState<OrderedCollection[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setLoading(true);
    setError(null);
    api
      .zoteroCollections()
      .then(
        (list) => {
          if (current) setCollections(orderCollections(list));
        },
        (err: unknown) => {
          if (current) setError(readError(err));
        },
      )
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [enabled]);
  return { collections, loading, error };
}
