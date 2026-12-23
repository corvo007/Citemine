import { asRecord } from "@/Lib/Records";
import type { DrAgentNote, DrTimelineEvent } from "@/Stores/DrStore";
import { progressLineSchema, type ProgressLine } from "@/Types/Progress";

/**
 * The run as the timeline shows it: stage dividers, run-level milestones, and one card per agent
 * run holding that agent's own steps. Parallel researchers interleave in the event log; grouping
 * them here is what lets each one be read start to finish.
 */
export type TimelineBlock =
  | { kind: "stage"; key: string; phase: string; data: Record<string, unknown>; round: number | null }
  | { kind: "milestone"; key: string; event: DrTimelineEvent }
  | { kind: "agent"; key: string; run: AgentRun };

export type AgentStep =
  | { kind: "note"; key: string; note: DrAgentNote }
  /**
   * `progress` holds coded lines, worded when shown. `callId` names the call its progress reports on.
   */
  | {
      kind: "tool";
      key: string;
      tool: string;
      callId: string | null;
      detail: string | null;
      progress: ProgressLine[];
    }
  | { kind: "todo"; key: string; data: Record<string, unknown> }
  | { kind: "draft"; key: string; title: string; text: string }
  /** The agent waited for its model service to recover (dr_agent_waiting): attempt, seconds, error. */
  | { kind: "waiting"; key: string; data: Record<string, unknown> };

export interface AgentRun {
  key: string;
  agentId: string;
  subQuestion: string | null;
  sectionTitle: string | null;
  steps: AgentStep[];
  /** Tool calls by name, most used first; bookkeeping (manage_todo) and batch wrappers left out. */
  toolCounts: Array<[string, number]>;
  /** dr_agent_done payload once the agent has finished. */
  done: Record<string, unknown> | null;
  /** The error an agent stopped on while the run went on (dr_agent_failed). */
  failure: string | null;
  /** The run stopped before it finished, and a resume started the run again after it. */
  interrupted: boolean;
}

export type AgentRole =
  | "coordinator"
  | "researcher"
  | "evaluator"
  | "outline"
  | "writer"
  | "chapterLead"
  | "reviewer"
  | "revision"
  | "other";

/** Phases that open a stage of the run. */
const STAGE_PHASES = new Set([
  "coordinator_warmup",
  "researching",
  "evaluating",
  "re_decomposing",
  "writing",
  "reviewing",
  "revising",
  "resumed",
]);
/** Phases and events the stage dividers and agent cards already say. */
const SILENT_PHASES = new Set(["stats", "writing_outline", "writing_sections"]);
/**
 * Steps no agent card shows (the callout boxes, the abstract): shown while they run, then replaced in
 * place by the phase that ends them, keyed here by the phase that started them.
 */
const PHASE_STARTS: Partial<Record<string, string>> = {
  co_cited_recalled: "recalling_co_cited",
  writing_boxes_done: "writing_boxes",
  writing_abstract_done: "writing_abstract",
  writing_availability_done: "writing_abstract",
};
/** Runs before 12-05 marked a chapter lead's title with this; the card's label says it now. */
const LEGACY_LEAD_SUFFIX = " (Lead)";
const SILENT_TYPES = new Set(["dr_agent_status", "dr_role_handoff", "dr_review_start", "dr_revision_start"]);
const AGENT_EVENT_TYPES = new Set([
  "dr_agent_start",
  "dr_agent_tool",
  "dr_todo_update",
  "dr_agent_done",
  "dr_agent_failed",
  "dr_agent_waiting",
]);
/** The todo snapshot in dr_todo_update carries what a manage_todo call changed. */
const UNCOUNTED_TOOLS = new Set(["manage_todo", "batch_execute"]);

type Item = { order: number } & (
  | { kind: "event"; event: DrTimelineEvent }
  | { kind: "note"; note: DrAgentNote; index: number }
);

const evaluationEventCache = new WeakMap<DrTimelineEvent, DrTimelineEvent>();
const progressLineCache = new WeakMap<DrTimelineEvent, ProgressLine | null>();

function normalizedEvaluationEvent(event: DrTimelineEvent): DrTimelineEvent {
  const cached = evaluationEventCache.get(event);
  if (cached != null) return cached;
  const conflicts = readConflicts(event.data.conflicts);
  const normalized: DrTimelineEvent = { ...event, data: { ...event.data, conflicts } };
  evaluationEventCache.set(event, normalized);
  return normalized;
}

function cachedProgressLine(event: DrTimelineEvent): ProgressLine | null {
  if (progressLineCache.has(event)) return progressLineCache.get(event) ?? null;
  const parsed = progressLineSchema.safeParse(event.data.progress);
  const value = parsed.success ? parsed.data : null;
  progressLineCache.set(event, value);
  return value;
}

export function buildTimeline(
  timeline: readonly DrTimelineEvent[],
  notes: readonly DrAgentNote[],
  previous?: readonly TimelineBlock[],
): TimelineBlock[] {
  // A live note follows the agent's latest event; a persisted one sits at its own seq.
  const items: Item[] = [
    ...timeline.map((event): Item => ({ order: event.seq, kind: "event", event })),
    ...notes.map((note, index): Item => ({ order: note.seq ?? note.anchor + 0.5, kind: "note", note, index })),
  ].sort((a, b) => a.order - b.order);

  const blocks: TimelineBlock[] = [];
  const latestRun = new Map<string, AgentRun>();
  const runCount = new Map<string, number>();
  let round: number | null = null;

  const openRun = (agentId: string): AgentRun => {
    const index = runCount.get(agentId) ?? 0;
    runCount.set(agentId, index + 1);
    const run: AgentRun = {
      key: `${agentId}#${index}`,
      agentId,
      subQuestion: null,
      sectionTitle: null,
      steps: [],
      toolCounts: [],
      done: null,
      failure: null,
      interrupted: false,
    };
    latestRun.set(agentId, run);
    blocks.push({ kind: "agent", key: run.key, run });
    return run;
  };
  // A finished, failed or interrupted run takes no more work: the evaluator of round 2, or a writer's
  // section written again after a resume, is a new card.
  const runForWork = (agentId: string): AgentRun => {
    const current = latestRun.get(agentId);
    return current == null || isEnded(current) ? openRun(agentId) : current;
  };

  for (const item of items) {
    if (item.kind === "note") {
      runForWork(item.note.agentId).steps.push({ kind: "note", key: `note-${item.index}`, note: item.note });
      continue;
    }
    const { event } = item;
    const data = event.data;
    if (SILENT_TYPES.has(event.type)) continue;

    if (event.type === "dr_progress") {
      const phase = typeof data.phase === "string" ? data.phase : "";
      if (SILENT_PHASES.has(phase)) continue;
      const started = PHASE_STARTS[phase];
      if (started != null) {
        const index = blocks.findLastIndex(
          (block) =>
            block.kind === "milestone" && block.event.type === "dr_progress" && block.event.data.phase === started,
        );
        if (index >= 0) blocks.splice(index, 1);
      }
      if (phase === "researching" && typeof data.round === "number") round = data.round;
      // Whatever had not finished when the run stopped was cut off there; the resume starts it anew.
      if (phase === "resumed") {
        for (const run of latestRun.values()) if (!isEnded(run)) run.interrupted = true;
      }
      if (STAGE_PHASES.has(phase)) blocks.push({ kind: "stage", key: `stage-${event.seq}`, phase, data, round });
      else blocks.push({ kind: "milestone", key: `event-${event.seq}`, event });
      continue;
    }

    if (event.type === "dr_writing_section") {
      // The post-revision copies of every section are the report itself, shown in the report tab.
      // Assembled multi-subsection chapter summaries do not correspond to their own agent loop.
      if (data.final === true || data.assembled === true || typeof data.sectionIndex !== "number") continue;
      const agentId = typeof data.agentId === "string" ? data.agentId : `writer-section-${data.sectionIndex + 1}`;
      const rawTitle = typeof data.title === "string" ? data.title : "";
      const title =
        data.subIndex === -1 && rawTitle.endsWith(LEGACY_LEAD_SUFFIX)
          ? rawTitle.slice(0, -LEGACY_LEAD_SUFFIX.length)
          : rawTitle;
      if (data.status === "writing") {
        runForWork(agentId).sectionTitle = title;
      } else if (data.status === "done" && typeof data.text === "string") {
        const run = latestRun.get(agentId) ?? openRun(agentId);
        run.steps.push({ kind: "draft", key: `event-${event.seq}`, title, text: data.text });
      }
      continue;
    }

    if (event.type === "dr_decomposed") {
      blocks.push({ kind: "milestone", key: `event-${event.seq}`, event });
      continue;
    }

    if (event.type === "dr_evaluation") {
      blocks.push({ kind: "milestone", key: `event-${event.seq}`, event: normalizedEvaluationEvent(event) });
      continue;
    }

    if (AGENT_EVENT_TYPES.has(event.type) && typeof data.agentId === "string") {
      applyAgentEvent(event, data.agentId, { latestRun, openRun, runForWork });
      continue;
    }
    blocks.push({ kind: "milestone", key: `event-${event.seq}`, event });
  }

  for (const run of runsOf(blocks)) run.toolCounts = countTools(run.steps);
  return previous != null && previous.length > 0 ? reconcileBlocks(blocks, previous) : blocks;
}

/**
 * Counts agent cards produced by `buildTimeline(timeline, notes)` as a primitive number so header
 * selectors can subscribe without re-rendering when streaming notes append text to existing cards.
 */
export function countAgentRuns(timeline: readonly DrTimelineEvent[], notes: readonly DrAgentNote[]): number {
  return buildTimeline(timeline, notes).reduce((count, block) => count + (block.kind === "agent" ? 1 : 0), 0);
}

/**
 * Reuses previous `TimelineBlock` and `AgentRun` object references for blocks whose content did not
 * change, so memoised `AgentCard`, `Milestone`, and `StageDivider` siblings skip re-rendering while
 * a single agent streams prose or reasoning deltas.
 */
function reconcileBlocks(next: TimelineBlock[], previous: readonly TimelineBlock[]): TimelineBlock[] {
  const prevByKey = new Map<string, TimelineBlock>();
  for (const block of previous) prevByKey.set(block.key, block);
  let allSame = next.length === previous.length;
  const merged = next.map((block, index) => {
    const prev = prevByKey.get(block.key);
    const chosen = prev != null && sameTimelineBlock(prev, block) ? prev : block;
    if (allSame && chosen !== previous[index]) allSame = false;
    return chosen;
  });
  return allSame ? (previous as TimelineBlock[]) : merged;
}

function sameTimelineBlock(a: TimelineBlock, b: TimelineBlock): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "stage" && b.kind === "stage") {
    return a.phase === b.phase && a.data === b.data && a.round === b.round;
  }
  if (a.kind === "milestone" && b.kind === "milestone") {
    return a.event === b.event;
  }
  if (a.kind === "agent" && b.kind === "agent") {
    return sameAgentRun(a.run, b.run);
  }
  return false;
}

function sameAgentRun(a: AgentRun, b: AgentRun): boolean {
  if (
    a.agentId !== b.agentId ||
    a.subQuestion !== b.subQuestion ||
    a.sectionTitle !== b.sectionTitle ||
    a.done !== b.done ||
    a.failure !== b.failure ||
    a.interrupted !== b.interrupted ||
    a.steps.length !== b.steps.length
  ) {
    return false;
  }
  for (let i = 0; i < a.steps.length; i += 1) {
    const stepA = a.steps[i];
    const stepB = b.steps[i];
    if (stepA == null || stepB == null || !sameAgentStep(stepA, stepB)) return false;
  }
  return true;
}

function sameAgentStep(a: AgentStep, b: AgentStep): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if (a.kind === "note" && b.kind === "note") return a.note === b.note;
  if (a.kind === "todo" && b.kind === "todo") return a.data === b.data;
  if (a.kind === "waiting" && b.kind === "waiting") return a.data === b.data;
  if (a.kind === "draft" && b.kind === "draft") return a.title === b.title && a.text === b.text;
  if (a.kind === "tool" && b.kind === "tool") {
    if (
      a.tool !== b.tool ||
      a.callId !== b.callId ||
      a.detail !== b.detail ||
      a.progress.length !== b.progress.length
    ) {
      return false;
    }
    for (let i = 0; i < a.progress.length; i += 1) {
      if (a.progress[i] !== b.progress[i]) return false;
    }
    return true;
  }
  return false;
}

function applyAgentEvent(
  event: DrTimelineEvent,
  agentId: string,
  runs: {
    latestRun: Map<string, AgentRun>;
    openRun: (agentId: string) => AgentRun;
    runForWork: (agentId: string) => AgentRun;
  },
): void {
  const data = event.data;
  const key = `event-${event.seq}`;
  if (event.type === "dr_agent_start") {
    // A start after earlier work (a resumed run restarts its agents) opens a fresh card.
    const current = runs.latestRun.get(agentId);
    const fresh = current != null && !isEnded(current) && current.steps.length === 0;
    const run = fresh ? current : runs.openRun(agentId);
    // Only a researcher's is its task; the outline agent's ("Outline planning") repeats its label in English.
    run.subQuestion =
      agentRole(agentId).role === "researcher" && typeof data.subQuestion === "string" ? data.subQuestion : null;
    return;
  }
  if (event.type === "dr_agent_done") {
    (runs.latestRun.get(agentId) ?? runs.openRun(agentId)).done = data;
    return;
  }
  if (event.type === "dr_agent_failed") {
    (runs.latestRun.get(agentId) ?? runs.openRun(agentId)).failure = typeof data.error === "string" ? data.error : "";
    return;
  }
  const run = runs.runForWork(agentId);
  if (event.type === "dr_todo_update") {
    run.steps.push({ kind: "todo", key, data });
    return;
  }
  if (event.type === "dr_agent_waiting") {
    run.steps.push({ kind: "waiting", key, data });
    return;
  }
  const tool = typeof data.tool === "string" ? data.tool : "tool";
  if (tool === "manage_todo") return;
  const detail = typeof data.detail === "string" ? data.detail : null;
  const callId = typeof data.callId === "string" ? data.callId : null;
  // ingest_papers reports progress ("Ingested 3/10") as further events under the same tool name, as a
  // coded line in `progress`.
  const progress = cachedProgressLine(event);
  if (progress != null) {
    // A step's calls, and a batch_execute's, run together, so the call reporting is not always the
    // latest step: it is the one its callId names (the latest such, as providers may reuse ids from
    // step to step).
    const owner = run.steps.findLast((step) => step.kind === "tool" && step.tool === tool && step.callId === callId);
    if (owner?.kind === "tool") owner.progress.push(progress);
    else run.steps.push({ kind: "tool", key, tool, callId, detail: null, progress: [progress] });
    return;
  }
  run.steps.push({ kind: "tool", key, tool, callId, detail, progress: [] });
}

/** The run takes no more work: it finished, failed, or a resume cut it off. */
function isEnded(run: AgentRun): boolean {
  return run.done != null || run.failure != null || run.interrupted;
}

function runsOf(blocks: TimelineBlock[]): AgentRun[] {
  return blocks.flatMap((block) => (block.kind === "agent" ? [block.run] : []));
}

function countTools(steps: AgentStep[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const step of steps) {
    if (step.kind !== "tool" || step.detail == null || UNCOUNTED_TOOLS.has(step.tool)) continue;
    counts.set(step.tool, (counts.get(step.tool) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

/**
 * Agent ids are assigned by the orchestrator and writer: `agent-r<round>-<n>`, `writer-outline`,
 * `writer-section-<n>`, `writer-section-<n>-<m>` and a chapter's lead `writer-section-<n>-lead`.
 */
export function agentRole(agentId: string): { role: AgentRole; ordinal: string | null } {
  if (agentId === "coordinator" || agentId === "evaluator" || agentId === "reviewer" || agentId === "revision") {
    return { role: agentId, ordinal: null };
  }
  if (agentId === "writer-outline") return { role: "outline", ordinal: null };
  if (agentId.startsWith("agent-r")) return { role: "researcher", ordinal: agentId.slice("agent-r".length) };
  const lead = /^writer-section-(\d+)-lead$/u.exec(agentId);
  if (lead != null) return { role: "chapterLead", ordinal: lead[1] ?? null };
  if (agentId.startsWith("writer-section-"))
    return { role: "writer", ordinal: agentId.slice("writer-section-".length) };
  return { role: "other", ordinal: null };
}

/**
 * Tool arguments as the call ran with them. Runs before 11-01 stored the model's text, which the
 * backend repairs before running a call, and runs before arguments were stored whole kept only their
 * first 200 characters: text that does not parse is shown as the text it is.
 */
export function parseToolArgs(detail: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(detail);
    return value != null && typeof value === "object" && !Array.isArray(value) ? asRecord(value) : null;
  } catch {
    return null;
  }
}

export type ToolSummary =
  | { kind: "text"; text: string }
  | { kind: "candidates"; count: number }
  | { kind: "batch"; count: number };

/** One line naming what a call asked for: its queries, the paper it read, or the ids it looked up. */
export function summarizeToolCall(tool: string, args: Record<string, unknown>): ToolSummary | null {
  if (tool === "batch_execute" && Array.isArray(args.calls)) return { kind: "batch", count: args.calls.length };
  if (tool === "ingest_papers" && Array.isArray(args.candidateIds)) {
    return { kind: "candidates", count: args.candidateIds.length };
  }
  if (isStringList(args.queries)) return { kind: "text", text: args.queries.join(" · ") };
  if (typeof args.query === "string") return { kind: "text", text: args.query };
  if (tool === "read_paper" && typeof args.paperId === "string") {
    const end = typeof args.end === "number" ? args.end : args.start;
    const range = typeof args.start === "number" ? ` · ${args.start}–${String(end)}` : "";
    return { kind: "text", text: `${args.paperId}${range}` };
  }
  const parts = Object.values(args).flatMap((value): string[] => {
    if (typeof value === "string" && value.length > 0) return [value];
    if (isStringList(value)) return [value.join(", ")];
    return [];
  });
  return parts.length > 0 ? { kind: "text", text: parts.join(" · ") } : null;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string");
}

/** A place where the evaluator found the sources disagreeing, and the papers (ids) involved. */
export interface EvaluationConflict {
  claim: string;
  papers: string[];
}

export function readConflicts(value: unknown): EvaluationConflict[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const conflict = asRecord(item);
    if (typeof conflict.claim !== "string" || conflict.claim.length === 0) return [];
    return [{ claim: conflict.claim, papers: isStringList(conflict.papers) ? conflict.papers : [] }];
  });
}
