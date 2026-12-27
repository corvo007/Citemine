import { useCallback, useEffect, useRef, useState } from "react";
import {
  initialPaperUploadState,
  lostPaperUpload,
  reducePaperUploadEvent,
  type PaperUploadState,
} from "@/Features/Papers/Upload";
import { isPdfFileName } from "@backend/Lib/Acquisition/StoredPdfUrl";
import { api, ApiError } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import { reconnectPaperUpload, streamPaperUpload } from "@/Lib/Sse/Stream";

const UPLOAD_TASK_KEY = "citemine.uploadTaskId";

export interface PaperUploadControls {
  state: PaperUploadState;
  start: (files: File[]) => void;
  /** Ask the upload to stop; it reports when it has, with what it ingested by then. */
  cancel: () => void;
  /** Clear a finished upload report. */
  dismiss: () => void;
}

function isCleanSuccess(state: PaperUploadState): boolean {
  if (!state.done || state.failed || state.cancelled || state.result == null) return false;
  const r = state.result;
  return r.ingested > 0 && r.failed === 0 && r.duplicates === 0 && r.abstractOnly === 0 && r.cancelled === 0;
}

/**
 * The paper library's upload: started here, or followed again after the page was left or reloaded (the
 * backend task survives disconnects). `onEnded` runs once for each upload that ends with a result,
 * stopped part-way or not: it changed papers and counts.
 */
export function usePaperUpload({
  targetLibraryId,
  onEnded,
}: {
  /** Where uploaded PDFs are tagged; null while the libraries load. */
  targetLibraryId: string | null;
  onEnded: () => void;
}): PaperUploadControls {
  const [state, setState] = useState<PaperUploadState>(initialPaperUploadState);
  const controllerRef = useRef<AbortController | null>(null);
  const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAutoDismiss = useCallback(() => {
    if (autoDismissTimerRef.current != null) {
      clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearAutoDismiss();
    setState(initialPaperUploadState);
  }, [clearAutoDismiss]);

  const applyEvent = useCallback((event: { type: string; data: unknown }) => {
    setState((current) => reducePaperUploadEvent(current, event));
  }, []);

  const ended = useRef<PaperUploadState["result"]>(null);
  useEffect(() => {
    if (!state.done || state.result == null || ended.current === state.result) return;
    ended.current = state.result;
    onEnded();
  }, [onEnded, state.done, state.result]);

  // Persist the in-flight upload taskId so progress can be resumed after navigation/refresh; forget
  // it once the upload has ended, not when this page only lost its stream (as a reload does).
  useEffect(() => {
    if (state.taskId != null && !state.done) {
      localStorage.setItem(UPLOAD_TASK_KEY, state.taskId);
    } else if (state.done && !state.lost) {
      localStorage.removeItem(UPLOAD_TASK_KEY);
    }
  }, [state.taskId, state.done, state.lost]);

  // On mount, reconnect to a still-running upload task (the backend task survives disconnects).
  useEffect(() => {
    const taskId = localStorage.getItem(UPLOAD_TASK_KEY);
    if (taskId == null) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ ...initialPaperUploadState, running: true, taskId, detail: { key: "papers.resumingUpload" } });
    void reconnectPaperUpload(taskId, { signal: controller.signal, onEvent: applyEvent })
      .catch((error) => {
        if (isAbortLike(error)) return;
        // The backend forgets a finished task after a while: then there is nothing left to show.
        if (error instanceof ApiError && error.status === 404) {
          localStorage.removeItem(UPLOAD_TASK_KEY);
          setState(initialPaperUploadState);
        } else setState((current) => lostPaperUpload(current, readError(error)));
      })
      .finally(() => {
        if (controllerRef.current === controller) controllerRef.current = null;
      });
    return () => {
      if (controllerRef.current === controller) {
        controller.abort();
        controllerRef.current = null;
      }
    };
  }, [applyEvent]);

  // Automatically dismiss clean successes after a brief pause so the upload panel stays clean.
  useEffect(() => {
    if (isCleanSuccess(state)) {
      clearAutoDismiss();
      autoDismissTimerRef.current = setTimeout(() => {
        setState(initialPaperUploadState);
      }, 3500);
    }
    return () => {
      clearAutoDismiss();
    };
  }, [clearAutoDismiss, state]);

  useEffect(
    () => () => {
      clearAutoDismiss();
      controllerRef.current?.abort();
    },
    [clearAutoDismiss],
  );

  const start = useCallback(
    (files: File[]) => {
      clearAutoDismiss();
      const pdfFiles = files.filter((file) => isPdfFileName(file.name));
      if (pdfFiles.length === 0) {
        setState({ ...initialPaperUploadState, done: true, failed: true, error: { key: "papers.noPdfSelected" } });
        return;
      }
      // Uploads go to the library picked beside the button; the libraries may still be loading.
      const target = targetLibraryId;
      if (target == null) {
        setState({ ...initialPaperUploadState, done: true, failed: true, error: { key: "papers.noTargetLibrary" } });
        return;
      }
      controllerRef.current?.abort();
      setState({
        ...initialPaperUploadState,
        running: true,
        detail: { key: "papers.uploading", values: { count: pdfFiles.length } },
      });

      const controller = new AbortController();
      controllerRef.current = controller;
      void streamPaperUpload(pdfFiles, target, {
        signal: controller.signal,
        onEvent: applyEvent,
      })
        .catch((error) => {
          if (!isAbortLike(error)) setState((current) => lostPaperUpload(current, readError(error)));
        })
        .finally(() => {
          if (controllerRef.current === controller) controllerRef.current = null;
        });
    },
    [applyEvent, targetLibraryId],
  );

  // A running upload is asked to stop and followed until it says what it ingested before stopping; one
  // the server has not named yet (its files still sending) is stopped by dropping the request.
  const taskId = state.taskId;
  const cancel = useCallback(() => {
    if (taskId == null) {
      controllerRef.current?.abort();
      setState({ ...initialPaperUploadState, done: true, cancelled: true });
      return;
    }
    setState((current) => ({ ...current, cancelled: true, cancelError: null }));
    api.cancelPaperTask(taskId).catch((error: unknown) => {
      // 404: the upload had already ended; its result and `done` come on the stream.
      if (error instanceof ApiError && error.status === 404) return;
      setState((current) => ({ ...current, cancelled: false, cancelError: readError(error) }));
    });
  }, [taskId]);

  return { state, start, cancel, dismiss };
}
