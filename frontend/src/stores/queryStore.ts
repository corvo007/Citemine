import { create } from "zustand";
import type { SseEnvelope } from "@/lib/sse/events";

export interface EvidenceEvent {
  contextId: string;
  paperId?: string | null;
  summary: string;
  score: number;
  docTitle: string | null;
  docAuthors: string[] | null;
  docYear: number | null;
  pdfUrl?: string | null;
  fulltextSource?: string | null;
  externalUrl?: string | null;
  replay?: boolean;
  [key: string]: unknown;
}

export interface QueryRunState {
  queryId: string | null;
  statusStep: string;
  statusDetail: string;
  evidence: EvidenceEvent[];
  answer: string;
  done: boolean;
  error: string | null;
}

export const initialQueryRunState: QueryRunState = {
  queryId: null,
  statusStep: "idle",
  statusDetail: "",
  evidence: [],
  answer: "",
  done: false,
  error: null,
};

export function reduceQueryEvent(state: QueryRunState, envelope: SseEnvelope): QueryRunState {
  const data = asRecord(envelope.data);
  switch (envelope.type) {
    case "status":
      return {
        ...state,
        queryId: typeof data.queryId === "string" ? data.queryId : state.queryId,
        statusStep: typeof data.step === "string" ? data.step : state.statusStep,
        statusDetail: typeof data.detail === "string" ? data.detail : state.statusDetail,
      };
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
}

export const useQueryStore = create<QueryStore>((set) => ({
  ...initialQueryRunState,
  reset: () => set(initialQueryRunState),
  applyEvent: (event) => set((state) => reduceQueryEvent(state, event)),
}));

function upsertEvidence(current: EvidenceEvent[], next: EvidenceEvent): EvidenceEvent[] {
  const index = current.findIndex((item) => item.contextId === next.contextId);
  if (index < 0) return [...current, next];
  const copy = current.slice();
  copy[index] = { ...copy[index], ...next };
  return copy;
}

function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function readText(data: Record<string, unknown>): string {
  return typeof data.text === "string" ? data.text : "";
}

function readError(data: Record<string, unknown>): string {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return "Unknown error";
}
