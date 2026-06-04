import type { SseEnvelope } from "@/lib/sse/events";
import type { ProgressEvent, SseStatusEvent, UploadResultEvent } from "@/types/api";

export interface PaperUploadState {
  taskId: string | null;
  running: boolean;
  done: boolean;
  detail: string | null;
  progress: ProgressEvent[];
  result: UploadResultEvent | null;
  error: string | null;
}

export const initialPaperUploadState: PaperUploadState = {
  taskId: null,
  running: false,
  done: false,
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
    return {
      ...state,
      result: data as unknown as UploadResultEvent,
      detail: `Imported ${readNumber(data.ingested)} / ${readNumber(data.total)} paper(s)`,
    };
  }
  if (envelope.type === "done") {
    return { ...state, running: false, done: true };
  }
  if (envelope.type === "error") {
    return { ...state, running: false, done: true, error: readError(data) };
  }
  return state;
}

function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function readError(data: Record<string, unknown>): string {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return "Unknown upload error";
}
