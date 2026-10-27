import { create } from "zustand";
import { readTitle, type SseEnvelope } from "@/lib/sse/events";
import { i18n } from "@/lib/i18n";
import { asRecord } from "@/lib/records";
import type { SseEvidenceEvent } from "@/types/api";

export type EvidenceEvent = SseEvidenceEvent & { replay?: boolean; [key: string]: unknown };

export interface QueryRunState {
  queryId: string | null;
  /** The run's generated name; null until it arrives (or when generating it failed). */
  title: string | null;
  statusStep: string;
  statusDetail: string;
  evidence: EvidenceEvent[];
  answer: string;
  done: boolean;
  cancelled: boolean;
  /** The run failed on the backend. */
  error: string | null;
  /** This page lost the run's stream, or never got it; the run itself may be fine. */
  connectionError: string | null;
}

export const initialQueryRunState: QueryRunState = {
  queryId: null,
  title: null,
  statusStep: "idle",
  statusDetail: "",
  evidence: [],
  answer: "",
  done: false,
  cancelled: false,
  error: null,
  connectionError: null,
};

export function reduceQueryEvent(state: QueryRunState, envelope: SseEnvelope): QueryRunState {
  const data = asRecord(envelope.data);
  switch (envelope.type) {
    case "status": {
      const step = typeof data.step === "string" ? data.step : state.statusStep;
      return {
        ...state,
        queryId: typeof data.queryId === "string" ? data.queryId : state.queryId,
        statusStep: step,
        statusDetail: typeof data.detail === "string" ? data.detail : state.statusDetail,
        done: step === "cancelled" ? true : state.done,
        cancelled: step === "cancelled" ? true : state.cancelled,
      };
    }
    case "progress": {
      // Pipeline stage transitions (planning → retrieval → reranking → evidence → answering)
      // arrive as stage-level progress events. Lower-level (paper/tool/provider) events carry no
      // `stage`, so they refresh the detail line without moving the stepper.
      const level = typeof data.level === "string" ? data.level : "";
      const stage = typeof data.stage === "string" ? data.stage : "";
      const detail = formatProgressDetail(data);
      // The reranked set follows the "evidence" stage; anything still marked as a retrieval preview
      // was not selected and goes away.
      const evidence = level === "stage" && stage === "evidence" ? state.evidence.filter((item) => item.preliminary !== true) : state.evidence;
      return {
        ...state,
        evidence,
        statusStep: level === "stage" && stage.length > 0 ? stage : state.statusStep,
        statusDetail: detail.length > 0 ? detail : state.statusDetail,
      };
    }
    case "title":
      return { ...state, title: readTitle(data) ?? state.title };
    case "evidence":
      return { ...state, evidence: upsertEvidence(state.evidence, data as unknown as EvidenceEvent) };
    case "answer_delta":
      return {
        ...state,
        answer: data.replay === true ? readText(data) : state.answer + readText(data),
      };
    case "answer":
      return { ...state, answer: readText(data) || state.answer, done: true };
    case "error":
      return { ...state, error: readError(data), done: true };
    case "done":
      return { ...state, done: true };
    default:
      return state;
  }
}

interface QueryStore extends QueryRunState {
  reset: () => void;
  applyEvent: (event: SseEnvelope) => void;
  /** The stream failed: this page stops following the run, which is not marked failed. */
  failConnection: (message: string) => void;
}

export const useQueryStore = create<QueryStore>((set) => ({
  ...initialQueryRunState,
  reset: () => set(initialQueryRunState),
  applyEvent: (event) => set((state) => reduceQueryEvent(state, event)),
  failConnection: (message) => set({ connectionError: message, done: true }),
}));

function upsertEvidence(current: EvidenceEvent[], next: EvidenceEvent): EvidenceEvent[] {
  const index = current.findIndex((item) => item.contextId === next.contextId);
  if (index < 0) return [...current, next];
  const copy = current.slice();
  copy[index] = { ...copy[index], ...next, preliminary: next.preliminary === true };
  return copy;
}


/**
 * Human-readable line for a progress event. Provider/tool/paper events carry the same generic
 * message ("+38 papers") across many sources, so prefix with the source label that distinguishes
 * them — otherwise the live log shows a column of identical, contextless lines.
 */
export function formatProgressDetail(data: Record<string, unknown>): string {
  const message = typeof data.message === "string" ? data.message : "";
  const label =
    typeof data.provider === "string" && data.provider.length > 0
      ? data.provider
      : typeof data.toolName === "string" && data.toolName.length > 0
        ? data.toolName
        : typeof data.paperTitle === "string" && data.paperTitle.length > 0
          ? data.paperTitle
          : "";
  return label.length > 0 && message.length > 0 ? `${label}: ${message}` : message;
}

function readText(data: Record<string, unknown>): string {
  return typeof data.text === "string" ? data.text : "";
}

function readError(data: Record<string, unknown>): string {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return i18n.t("errors.unknown");
}
