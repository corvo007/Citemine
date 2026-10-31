import type { SseEnvelope } from "@/Lib/Sse/Events";
import { progressDetailMessage } from "@/Lib/Progress";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import type { ProgressEvent, SseStatusEvent, UploadResultEvent } from "@/Lib/Api/Types";

export interface PaperUploadState {
  taskId: string | null;
  running: boolean;
  done: boolean;
  /** The user stopped it; distinct from a failure. */
  cancelled: boolean;
  /** Ended with an error event; `error` carries the server's message when it sent one. */
  failed: boolean;
  /**
   * This page stopped hearing from the upload without seeing it end (a dropped connection, or the page
   * unloading, which drops the stream too): it may still run, so its task id is kept to follow again.
   */
  lost: boolean;
  detail: UiMessage | null;
  progress: ProgressEvent[];
  result: UploadResultEvent | null;
  error: UiMessage | null;
}

export const initialPaperUploadState: PaperUploadState = {
  taskId: null,
  running: false,
  done: false,
  cancelled: false,
  failed: false,
  lost: false,
  detail: null,
  progress: [],
  result: null,
  error: null,
};

export function reducePaperUploadEvent(state: PaperUploadState, envelope: SseEnvelope): PaperUploadState {
  const data = asRecord(envelope.data);
  // The server's status lines ("Upload started", "Processing 3 PDF(s)") repeat what the page already
  // says in its own language when an upload starts or resumes; only the taskId is news.
  if (envelope.type === "status") {
    const status = data as SseStatusEvent;
    return {
      ...state,
      taskId: typeof status.taskId === "string" ? status.taskId : state.taskId,
      running: true,
      done: false,
      error: null,
    };
  }
  if (envelope.type === "progress") {
    const progress = data as ProgressEvent;
    const detail = progressDetailMessage(data);
    return {
      ...state,
      running: true,
      done: false,
      progress: [...state.progress.slice(-19), progress],
      detail: typeof detail !== "string" || detail.length > 0 ? detail : state.detail,
    };
  }
  if (envelope.type === "upload_result") {
    return { ...state, result: data as unknown as UploadResultEvent };
  }
  if (envelope.type === "done") {
    return { ...state, running: false, done: true };
  }
  if (envelope.type === "error") {
    return { ...state, running: false, done: true, failed: true, error: readError(data) };
  }
  return state;
}

/** The page lost the upload's stream; the upload itself may still run. */
export function lostPaperUpload(state: PaperUploadState, error: UiMessage): PaperUploadState {
  return { ...state, running: false, done: true, failed: true, lost: true, error };
}

function readError(data: Record<string, unknown>): string | null {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return null;
}
