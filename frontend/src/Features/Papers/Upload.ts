import type { SseEnvelope } from "@/Lib/Sse/Events";
import { progressDetailMessage, withPaperLine, type PaperProgressLine } from "@/Lib/Progress";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import { runErrorMessage } from "@/Lib/Errors";
import type { BadgeTone } from "@/Components/Ui";
import { uploadResultEventSchema, type UploadResultEvent } from "@/Types/Api";

export interface PaperUploadState {
  taskId: string | null;
  running: boolean;
  done: boolean;
  /** The user asked to stop it (distinct from a failure); a running upload then says what it did by then. */
  cancelled: boolean;
  /** Why asking the upload to stop failed; it is still running. */
  cancelError: UiMessage | null;
  /** Ended with an error event; `error` carries the server's message when it sent one. */
  failed: boolean;
  /**
   * This page stopped hearing from the upload without seeing it end (a dropped connection, or the page
   * unloading, which drops the stream too): it may still run, so its task id is kept to follow again.
   */
  lost: boolean;
  /** The upload's own latest line ("正在上传 3 个 PDF", the embedding stage), beside its papers' lines. */
  detail: UiMessage | null;
  /** One line per file, its latest event: named by the file until the paper has a title. */
  papers: PaperProgressLine[];
  result: UploadResultEvent | null;
  error: UiMessage | null;
}

export const initialPaperUploadState: PaperUploadState = {
  taskId: null,
  running: false,
  done: false,
  cancelled: false,
  cancelError: null,
  failed: false,
  lost: false,
  detail: null,
  papers: [],
  result: null,
  error: null,
};

export function reducePaperUploadEvent(state: PaperUploadState, envelope: SseEnvelope): PaperUploadState {
  const data = asRecord(envelope.data);
  // The server's status lines ("Upload started", "Processing 3 PDF(s)") repeat what the page already
  // says in its own language when an upload starts or resumes; only the taskId is news.
  if (envelope.type === "status") {
    return {
      ...state,
      taskId: typeof data.taskId === "string" ? data.taskId : state.taskId,
      running: true,
      done: false,
      error: null,
      detail: data.step === "ingesting" ? null : state.detail,
    };
  }
  if (envelope.type === "progress") {
    const papers = withPaperLine(state.papers, data);
    if (papers != null) return { ...state, running: true, done: false, papers };
    const detail = progressDetailMessage(data);
    return {
      ...state,
      running: true,
      done: false,
      detail: typeof detail !== "string" || detail.length > 0 ? detail : state.detail,
    };
  }
  if (envelope.type === "upload_result") {
    const result = uploadResultEventSchema.safeParse(envelope.data);
    return result.success ? { ...state, result: result.data } : { ...state, failed: true, error: result.error.message };
  }
  if (envelope.type === "done") {
    return { ...state, running: false, done: true };
  }
  if (envelope.type === "error") {
    const message = readError(data);
    const error = message == null ? null : runErrorMessage(data, message);
    return { ...state, running: false, done: true, failed: true, error };
  }
  return state;
}

/** The page lost the upload's stream; the upload itself may still run. */
export function lostPaperUpload(state: PaperUploadState, error: UiMessage): PaperUploadState {
  return { ...state, running: false, done: true, failed: true, lost: true, error };
}

/** What an upload did besides ingesting, worded as badges; outcomes it had none of are left out. */
export function summarizeUpload(result: UploadResultEvent): Array<{ text: UiMessage; tone: BadgeTone }> {
  const counts: Array<[string, number, BadgeTone]> = [
    ["papers.countDuplicates", result.duplicates, "neutral"],
    ["papers.countAbstractOnly", result.abstractOnly, "warn"],
    ["papers.countFailed", result.failed, "danger"],
    ["papers.countCancelled", result.cancelled, "neutral"],
  ];
  return counts
    .filter(([, count]) => count > 0)
    .map(([key, count, tone]) => ({ text: { key, values: { count } }, tone }));
}

function readError(data: Record<string, unknown>): string | null {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return null;
}
