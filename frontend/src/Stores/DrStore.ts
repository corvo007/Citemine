import { runErrorMessage } from "@/Lib/Errors";
import { create } from "zustand";
import { readTitle, type SseEnvelope } from "@/Lib/Sse/Events";
import { eventsFor } from "@/Lib/Sse/EventRegistry";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";

/**
 * Events the registry routes to Deep Research. The rest (dr_agent_tool_result, kept for run
 * diagnostics) are persisted with a seq too, and would otherwise show as rows named by their code.
 */
const DR_EVENTS = new Set<string>(eventsFor("deep-research"));
/** Event types consumed into report/agent state, never shown as timeline rows. */
const TIMELINE_EXCLUDED = new Set([
  "dr_agent_text",
  "dr_agent_thinking",
  "dr_ask_user_resolved",
  "answer_delta",
  "answer",
  "title",
]);

export interface DrTimelineEvent {
  seq: number;
  type: string;
  data: Record<string, unknown>;
}

/** What one agent wrote or reasoned during one LLM call. */
export interface DrAgentNote {
  /** seq of the persisted row; null while it is being streamed live. */
  seq: number | null;
  /** Where it sits among the run's events: its own seq, or for a live note the seq it follows. */
  anchor: number;
  agentId: string;
  kind: "text" | "thinking";
  text: string;
  /** Written in the agent's summary step: its handoff to the next agent, shown in the research notes. */
  summary: boolean;
}

export interface DrInteractionOption {
  label: string;
  description?: string;
}

export interface DrPendingInteraction {
  interactionId: string;
  header?: string;
  question: UiMessage;
  options: DrInteractionOption[];
  multiSelect: boolean;
  isCheckpoint: boolean;
  /** Which orchestrator checkpoint this is ("research_plan"), for the page to word it; null for others. */
  checkpoint: string | null;
  /** The plan checkpoint's sub-questions. */
  subQuestions: string[];
}

export interface DrAggregateStats {
  agentsCompleted: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  estimatedCost: number;
}

const EMPTY_AGGREGATE: DrAggregateStats = {
  agentsCompleted: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  estimatedCost: 0,
};

/**
 * When the run was active, from the times (`at`) of its persisted events. Agents run in parallel, so
 * their loop times overlap and do not add up to the run's. A resume starts a new stretch: the wait
 * between a failure and its resume is not run time.
 */
export interface DrRunClock {
  /** Active time of the stretches before the current one. */
  priorMs: number;
  /** First and latest event of the current stretch (epoch ms); null before any. */
  startAt: number | null;
  lastAt: number | null;
}

const EMPTY_CLOCK: DrRunClock = { priorMs: 0, startAt: null, lastAt: null };

export interface DrRunState {
  /** The run's generated name; null until it arrives (or when generating it failed). */
  title: string | null;
  timeline: DrTimelineEvent[];
  /** Each agent's own text and reasoning, kept apart from the structured timeline. */
  notes: DrAgentNote[];
  /** Persisted text/reasoning rows that name no agent: runs recorded before rows carried one. */
  unattributedNotes: number;
  /**
   * The seq each agent's next live note follows: its latest event while it runs. A finished agent's
   * (null, or an agent not seen yet) next note opens its next run, which follows the run's latest
   * event when that note arrives, as its persisted row will; the note's anchor is then kept here.
   */
  liveNoteAnchor: Record<string, number | null>;
  report: string;
  lastSeq: number;
  /**
   * The run's agents' own stats (dr_agent_done) summed, as its stored cost is. The backend's running
   * totals (dr_progress phase:stats) restarted from zero after a daemon restart in runs before 11-01.
   */
  aggregateStats: DrAggregateStats;
  clock: DrRunClock;
  /** Unresolved user interactions (orchestrator checkpoint or parallel researcher ask_user), keyed by interactionId. */
  pendingInteractions: DrPendingInteraction[];
  done: boolean;
  cancelled: boolean;
  /** Why the backend stopped the run ("Server restarted"); null when the user cancelled it. */
  stopReason: string | null;
  /** The run failed on the backend. */
  error: UiMessage | null;
  /** It failed or was cancelled after saving a stage, so it can continue from there (its end event says so). */
  resumable: boolean;
  /** This page lost the run's stream, or never got it; the run itself may be fine. */
  connectionError: UiMessage | null;
  /** The backend never answered, so following the run can be tried again on its own. */
  connectionRetryable: boolean;
}

export const initialDrRunState: DrRunState = {
  title: null,
  timeline: [],
  notes: [],
  unattributedNotes: 0,
  liveNoteAnchor: {},
  report: "",
  lastSeq: 0,
  aggregateStats: EMPTY_AGGREGATE,
  clock: EMPTY_CLOCK,
  pendingInteractions: [],
  done: false,
  cancelled: false,
  stopReason: null,
  error: null,
  resumable: false,
  connectionError: null,
  connectionRetryable: false,
};

/** An ended run asks nothing any more: any open interaction is no longer waiting for an answer. */
const ENDED: Pick<DrRunState, "done" | "pendingInteractions"> = {
  done: true,
  pendingInteractions: [],
};

export function reduceDrEvent(state: DrRunState, envelope: SseEnvelope): DrRunState {
  if (envelope.type === "done" && state.done) return state;
  const data = asRecord(envelope.data);
  const hasSeq = typeof data.seq === "number";
  const seq = typeof data.seq === "number" ? data.seq : state.lastSeq;
  // Buffered chunks (text/thinking) and report deltas are excluded from the timeline by type so
  // that live and reconnect look identical: live they arrive WITHOUT a seq (and the lastSeq
  // fallback would otherwise clobber the last persisted event); on reconnect they replay as
  // aggregate rows WITH a seq. The timeline shows only structured, seq-bearing events; report
  // text is consumed below into `report`.
  const structured = hasSeq && seq > 0 && DR_EVENTS.has(envelope.type) && !TIMELINE_EXCLUDED.has(envelope.type);
  const nextTimeline = structured ? upsertTimeline(state.timeline, { seq, type: envelope.type, data }) : state.timeline;
  const nextAnchor = structured ? anchorAfter(state.liveNoteAnchor, envelope.type, data, seq) : state.liveNoteAnchor;
  const nextLastSeq = hasSeq ? Math.max(state.lastSeq, seq) : state.lastSeq;
  const nextClock =
    typeof data.at === "number"
      ? advanceClock(state.clock, data.at, envelope.type === "dr_progress" && data.phase === "resumed")
      : state.clock;
  const baseChanged =
    nextTimeline !== state.timeline ||
    nextAnchor !== state.liveNoteAnchor ||
    nextLastSeq !== state.lastSeq ||
    nextClock !== state.clock;
  const base: DrRunState = baseChanged
    ? {
        ...state,
        timeline: nextTimeline,
        liveNoteAnchor: nextAnchor,
        lastSeq: nextLastSeq,
        clock: nextClock,
      }
    : state;

  if (envelope.type === "title") {
    return { ...base, title: readTitle(data) ?? base.title };
  }
  if (envelope.type === "dr_progress" && data.phase === "resumed") {
    return {
      ...base,
      done: false,
      cancelled: false,
      stopReason: null,
      error: null,
      resumable: false,
      pendingInteractions: [],
    };
  }
  if (envelope.type === "dr_agent_text" || envelope.type === "dr_agent_thinking") {
    return {
      ...base,
      ...reduceNote(base, envelope.type === "dr_agent_text" ? "text" : "thinking", data, hasSeq ? seq : null),
    };
  }
  if (envelope.type === "dr_agent_done") {
    return { ...base, aggregateStats: addAgentStats(base.aggregateStats, getRecord(data.stats)) };
  }
  if (envelope.type === "dr_ask_user" && typeof data.interactionId === "string") {
    const next: DrPendingInteraction = {
      interactionId: data.interactionId,
      header: typeof data.header === "string" ? data.header : undefined,
      question: typeof data.question === "string" ? data.question : { key: "dr.decisionRequired" },
      options: readOptions(data.options),
      multiSelect: data.multiSelect === true,
      isCheckpoint: data.isCheckpoint === true,
      checkpoint: typeof data.checkpoint === "string" ? data.checkpoint : null,
      subQuestions: readStrings(data.subQuestions),
    };
    const existing = base.pendingInteractions.findIndex((item) => item.interactionId === next.interactionId);
    const pendingInteractions =
      existing >= 0
        ? base.pendingInteractions.map((item, idx) => (idx === existing ? next : item))
        : [...base.pendingInteractions, next];
    return { ...base, pendingInteractions };
  }
  if (envelope.type === "dr_ask_user_resolved" && typeof data.interactionId === "string") {
    return {
      ...base,
      pendingInteractions: base.pendingInteractions.filter((item) => item.interactionId !== data.interactionId),
    };
  }
  // Final report is authoritative: REPLACE (the Writer emits one full delta then one full answer).
  if (envelope.type === "answer") {
    return { ...base, report: typeof data.text === "string" ? data.text : base.report };
  }
  if (envelope.type === "answer_delta") {
    const text = typeof data.text === "string" ? data.text : "";
    return { ...base, report: data.replay === true ? text : base.report + text };
  }
  if (envelope.type === "dr_critical_error") {
    const message = typeof data.message === "string" ? data.message : readError(data);
    return { ...base, ...ENDED, error: message };
  }
  // Reconnect to a cancelled DR emits status{step:"cancelled"} then done{}. Mark it cancelled
  // so DrPage shows "已取消" instead of a green "完成". (status{step:"reconnected"} is ignored.)
  if (envelope.type === "status" && data.step === "cancelled") {
    const stopReason = typeof data.reason === "string" && data.reason.length > 0 ? data.reason : null;
    return { ...base, ...ENDED, cancelled: true, stopReason, resumable: data.resumable === true };
  }
  if (envelope.type === "done") {
    return { ...base, ...ENDED };
  }
  if (envelope.type === "error") {
    return { ...base, ...ENDED, error: runErrorMessage(data, readError(data)), resumable: data.resumable === true };
  }
  return base;
}

interface DrStore extends DrRunState {
  reset: () => void;
  applyEvent: (event: SseEnvelope) => void;
  /**
   * A snapshot is the run's whole state, so it replaces the current one in one update: a page loading
   * the run again keeps showing it until then and never passes through an empty run. A snapshot taken
   * after `afterSeq` (the page's lastSeq when it asked) holds only what the page lacks and continues
   * the current state instead.
   */
  applyReplay: (events: readonly SseEnvelope[], afterSeq?: number) => void;
  clearPendingInteraction: (interactionId?: string) => void;
  markCancelled: () => void;
  /** The stream failed: this page stops following the run, which is not marked failed. */
  failConnection: (message: UiMessage, retryable: boolean) => void;
}

export const useDrStore = create<DrStore>((set) => ({
  ...initialDrRunState,
  reset: () => set(initialDrRunState),
  applyEvent: (event) => set((state) => reduceDrEvent(state, event)),
  applyReplay: (events, afterSeq = 0) =>
    set((state) => events.reduce<DrRunState>(reduceDrEvent, afterSeq > 0 ? continuedState(state) : initialDrRunState)),
  clearPendingInteraction: (interactionId) =>
    set((state) => ({
      pendingInteractions:
        interactionId != null ? state.pendingInteractions.filter((item) => item.interactionId !== interactionId) : [],
    })),
  markCancelled: () => set({ cancelled: true, done: true }),
  failConnection: (message, retryable) => set({ connectionError: message, connectionRetryable: retryable, done: true }),
}));

/**
 * What a snapshot of the events after the page's lastSeq continues: the structured events the page has,
 * without its notes or the failure that ended its stream. The snapshot brings every note back from its
 * persisted row (live, notes came as unnumbered chunks), so the notes and the anchors live notes moved
 * are rebuilt as a whole snapshot builds them.
 */
function continuedState(state: DrRunState): DrRunState {
  return {
    ...state,
    notes: [],
    unattributedNotes: 0,
    liveNoteAnchor: state.timeline.reduce<Record<string, number | null>>(
      (anchors, event) => anchorAfter(anchors, event.type, event.data, event.seq),
      {},
    ),
    done: false,
    cancelled: false,
    stopReason: null,
    error: null,
    resumable: false,
    connectionError: null,
    connectionRetryable: false,
  };
}

/** The seq an agent's next live note follows after one of its structured events: none once it is done. */
function anchorAfter(
  anchors: Record<string, number | null>,
  type: string,
  data: Record<string, unknown>,
  seq: number,
): Record<string, number | null> {
  // dr_agent_status only echoes the agent event just before it (after a dr_agent_done, too).
  if (typeof data.agentId !== "string" || type === "dr_agent_status") return anchors;
  return { ...anchors, [data.agentId]: type === "dr_agent_done" ? null : seq };
}

function getRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addAgentStats(current: DrAggregateStats, stats: Record<string, unknown> | null): DrAggregateStats {
  if (stats == null) return current;
  return {
    agentsCompleted: current.agentsCompleted + 1,
    totalInputTokens: current.totalInputTokens + num(stats.totalInputTokens),
    totalOutputTokens: current.totalOutputTokens + num(stats.totalOutputTokens),
    estimatedCost: current.estimatedCost + num(stats.estimatedCost),
  };
}

function advanceClock(clock: DrRunClock, at: number, resumed: boolean): DrRunClock {
  if (clock.startAt == null || clock.lastAt == null) return { ...clock, startAt: at, lastAt: at };
  if (resumed) return { priorMs: clock.priorMs + clock.lastAt - clock.startAt, startAt: at, lastAt: at };
  const nextLastAt = Math.max(clock.lastAt, at);
  return nextLastAt === clock.lastAt ? clock : { ...clock, lastAt: nextLastAt };
}

/** The run's active time: up to its latest event, or up to `now` while it is still running. */
export function runElapsedMs(clock: DrRunClock, now?: number): number {
  if (clock.startAt == null || clock.lastAt == null) return 0;
  return clock.priorMs + Math.max(now ?? clock.lastAt, clock.lastAt) - clock.startAt;
}

function readOptions(value: unknown): DrInteractionOption[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item): DrInteractionOption | null => {
      if (typeof item === "string") return item.length > 0 ? { label: item } : null;
      const record = getRecord(item);
      if (record != null && typeof record.label === "string" && record.label.length > 0) {
        return {
          label: record.label,
          description: typeof record.description === "string" ? record.description : undefined,
        };
      }
      return null;
    })
    .filter((item): item is DrInteractionOption => item != null);
}

function readStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function readError(data: Record<string, unknown>): UiMessage {
  for (const key of ["detail", "message", "error"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return { key: "errors.unknown" };
}

/**
 * A live chunk extends the agent's open note (same kind, nothing of the agent's in between); a
 * persisted row is its own note, placed by its seq. A persisted row that names no agent comes from
 * a run recorded when parallel agents' chunks shared one buffer: it belongs to no single agent.
 */
function reduceNote(
  state: DrRunState,
  kind: DrAgentNote["kind"],
  data: Record<string, unknown>,
  seq: number | null,
): Pick<DrRunState, "notes" | "unattributedNotes" | "liveNoteAnchor"> {
  const text = typeof data.text === "string" ? data.text : "";
  const { liveNoteAnchor, unattributedNotes } = state;
  if (typeof data.agentId !== "string") {
    return { notes: state.notes, unattributedNotes: unattributedNotes + (seq != null ? 1 : 0), liveNoteAnchor };
  }
  const agentId = data.agentId;
  const summary = data.summary === true;
  if (seq != null) {
    if (state.notes.some((note) => note.seq === seq)) return { notes: state.notes, unattributedNotes, liveNoteAnchor };
    return {
      notes: [...state.notes, { seq, anchor: seq, agentId, kind, text, summary }],
      unattributedNotes,
      liveNoteAnchor,
    };
  }
  const anchor = liveNoteAnchor[agentId] ?? state.lastSeq;
  // Kept, so the rest of this note (and the run's next notes) stay put while other agents' events arrive.
  const anchors = liveNoteAnchor[agentId] === anchor ? liveNoteAnchor : { ...liveNoteAnchor, [agentId]: anchor };
  const index = state.notes.findLastIndex((note) => note.agentId === agentId);
  const open = index >= 0 ? state.notes[index] : undefined;
  // A summary streams right after the agent's prose with no event between them: the flag splits the two.
  if (open != null && open.seq == null && open.kind === kind && open.anchor === anchor && open.summary === summary) {
    if (text.length === 0) return { notes: state.notes, unattributedNotes, liveNoteAnchor: anchors };
    const notes = state.notes.slice();
    notes[index] = { ...open, text: open.text + text };
    return { notes, unattributedNotes, liveNoteAnchor: anchors };
  }
  return {
    notes: [...state.notes, { seq: null, anchor, agentId, kind, text, summary }],
    unattributedNotes,
    liveNoteAnchor: anchors,
  };
}

function upsertTimeline(current: DrTimelineEvent[], next: DrTimelineEvent): DrTimelineEvent[] {
  if (current.length === 0 || (current.at(-1)?.seq ?? 0) < next.seq) return [...current, next];
  const index = current.findIndex((event) => event.seq === next.seq);
  if (index < 0) return [...current, next].sort((a, b) => a.seq - b.seq);
  const copy = current.slice();
  copy[index] = next;
  return copy;
}
