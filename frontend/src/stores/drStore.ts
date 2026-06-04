import { create } from "zustand";
import type { SseEnvelope } from "@/lib/sse/events";

export interface DrTimelineEvent {
  seq: number;
  type: string;
  data: Record<string, unknown>;
}

export interface AgentStatus {
  agentId: string;
  status: string;
  tool?: string;
  subQuestion?: string;
  stats?: unknown;
}

export interface DrPendingInteraction {
  interactionId: string;
  header?: string;
  question: string;
  options: string[];
  multiSelect: boolean;
  isCheckpoint: boolean;
}

export interface DrRunState {
  timeline: DrTimelineEvent[];
  agents: Record<string, AgentStatus>;
  report: string;
  lastSeq: number;
  stats: Record<string, unknown> | null;
  pendingInteractionId: string | null;
  pendingInteraction: DrPendingInteraction | null;
  done: boolean;
  error: string | null;
}

export const initialDrRunState: DrRunState = {
  timeline: [],
  agents: {},
  report: "",
  lastSeq: 0,
  stats: null,
  pendingInteractionId: null,
  pendingInteraction: null,
  done: false,
  error: null,
};

export function reduceDrEvent(state: DrRunState, envelope: SseEnvelope): DrRunState {
  const data = asRecord(envelope.data);
  const seq = typeof data.seq === "number" ? data.seq : state.lastSeq;
  const nextTimeline = seq > 0 ? upsertTimeline(state.timeline, { seq, type: envelope.type, data }) : state.timeline;
  const base = { ...state, timeline: nextTimeline, lastSeq: Math.max(state.lastSeq, seq) };

  if (envelope.type === "dr_agent_status" && typeof data.agentId === "string" && typeof data.status === "string") {
    return {
      ...base,
      agents: {
        ...base.agents,
        [data.agentId]: {
          agentId: data.agentId,
          status: data.status,
          tool: typeof data.tool === "string" ? data.tool : undefined,
          subQuestion: typeof data.subQuestion === "string" ? data.subQuestion : undefined,
          stats: data.stats,
        },
      },
    };
  }
  if (envelope.type === "dr_progress" && data.phase === "stats" && data.stats != null && typeof data.stats === "object") {
    return { ...base, stats: data.stats as Record<string, unknown> };
  }
  if (envelope.type === "dr_ask_user" && typeof data.interactionId === "string") {
    return {
      ...base,
      pendingInteractionId: data.interactionId,
      pendingInteraction: {
        interactionId: data.interactionId,
        header: typeof data.header === "string" ? data.header : undefined,
        question: typeof data.question === "string" ? data.question : "Decision required",
        options: readOptions(data.options),
        multiSelect: data.multiSelect === true,
        isCheckpoint: data.isCheckpoint === true,
      },
    };
  }
  if (envelope.type === "answer" || envelope.type === "answer_delta") {
    const text = typeof data.text === "string" ? data.text : "";
    return { ...base, report: data.replay === true ? text : base.report + text };
  }
  if (envelope.type === "done") {
    return { ...base, done: true };
  }
  if (envelope.type === "error") {
    return { ...base, done: true, error: readError(data) };
  }
  return base;
}

interface DrStore extends DrRunState {
  reset: () => void;
  applyEvent: (event: SseEnvelope) => void;
  clearPendingInteraction: () => void;
}

export const useDrStore = create<DrStore>((set) => ({
  ...initialDrRunState,
  reset: () => set(initialDrRunState),
  applyEvent: (event) => set((state) => reduceDrEvent(state, event)),
  clearPendingInteraction: () => set({ pendingInteraction: null, pendingInteractionId: null }),
}));

function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

function readOptions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string") return item;
      if (item != null && typeof item === "object" && typeof (item as { label?: unknown }).label === "string") {
        return (item as { label: string }).label;
      }
      return null;
    })
    .filter((item): item is string => item != null && item.length > 0);
}

function readError(data: Record<string, unknown>): string {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return "Unknown error";
}

function upsertTimeline(current: DrTimelineEvent[], next: DrTimelineEvent): DrTimelineEvent[] {
  const index = current.findIndex((event) => event.seq === next.seq);
  if (index < 0) return [...current, next].sort((a, b) => a.seq - b.seq);
  const copy = current.slice();
  copy[index] = next;
  return copy;
}
