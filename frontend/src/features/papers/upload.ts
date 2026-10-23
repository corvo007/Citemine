import type { SseEnvelope } from "@/lib/sse/events";
import type { ProgressEvent, SseStatusEvent, UploadResultEvent } from "@/types/api";

export interface PaperUploadState {
  taskId: string | null;
  running: boolean;
  done: boolean;
  /** The user stopped it; distinct from a failure. */
  cancelled: boolean;
  /** Ended with an error event; `error` carries the server's message when it sent one. */
  failed: boolean;
  detail: string | null;
  progress: ProgressEvent[];
  result: UploadResultEvent | null;
  error: string | null;
}

export const initialPaperUploadState: PaperUploadState = {
  taskId: null,
  running: false,
  done: false,
  cancelled: false,
  failed: false,
  detail: null,
  progress: [],
  result: null,
  error: null,
};

export function reducePaperUploadEvent(state: PaperUploadState, envelope: SseEnvelope): PaperUploadState {
  const data = asRecord(envelope.data);
  if (envelope.type === "status") {
    const status = data as SseStatusEvent;
    return {
      ...state,
      taskId: typeof status.taskId === "string" ? status.taskId : state.taskId,
      running: true,
      done: false,
      detail: typeof status.detail === "string" ? status.detail : state.detail,
      error: null,
    };
  }
  if (envelope.type === "progress") {
    const progress = data as ProgressEvent;
    return {
      ...state,
      running: true,
      done: false,
      progress: [...state.progress.slice(-19), progress],
      detail: typeof progress.message === "string" ? progress.message : state.detail,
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

function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function readError(data: Record<string, unknown>): string | null {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return null;
}
