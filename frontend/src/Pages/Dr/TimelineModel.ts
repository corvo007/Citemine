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
   * `progress` holds coded lines, worded when shown; runs before 2026-10-27 recorded plain text.
   * `callId` names the call its progress reports on; runs before 2026-11-01 name none.
   */
  | {
      kind: "tool";
      key: string;
      tool: string;
      callId: string | null;
      detail: string | null;
      progress: Array<ProgressLine | string>;
    }
  | { kind: "todo"; key: string; data: Record<string, unknown> }
  | { kind: "draft"; key: string; title: string; text: string };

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
  /** The run stopped before it finished, and a resume started the run again after it. */
  interrupted: boolean;
}

export type AgentRole = "coordinator" | "researcher" | "evaluator" | "writer" | "reviewer" | "revision" | "other";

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
const SILENT_PHASES = new Set(["stats", "writing_outline", "writing_sections", "writing_abstract"]);
const SILENT_TYPES = new Set(["dr_agent_status", "dr_role_handoff", "dr_review_start", "dr_revision_start"]);
const AGENT_EVENT_TYPES = new Set(["dr_agent_start", "dr_agent_tool", "dr_todo_update", "dr_agent_done"]);
/** The todo snapshot in dr_todo_update carries what a manage_todo call changed. */
const UNCOUNTED_TOOLS = new Set(["manage_todo", "batch_execute"]);

type Item = { order: number } & (
  | { kind: "event"; event: DrTimelineEvent }
  | { kind: "note"; note: DrAgentNote; index: number }
);

export function buildTimeline(timeline: readonly DrTimelineEvent[], notes: readonly DrAgentNote[]): TimelineBlock[] {
  // A live note follows the agent's latest event; a persisted one sits at its own seq.
  const items: Item[] = [
    ...timeline.map((event): Item => ({ order: event.seq, kind: "event", event })),
    ...notes.map((note, index): Item => ({ order: note.seq ?? note.anchor + 0.5, kind: "note", note, index })),
  ].sort((a, b) => a.order - b.order);

  const blocks: TimelineBlock[] = [];
  const latestRun = new Map<string, AgentRun>();
  const runCount = new Map<string, number>();
  let round: number | null = null;
  let decomposed = false;
  /** The evaluator's latest todo list: each dimension's output carries its conflicts. */
  let evaluatorTodos: unknown[] = [];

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
      interrupted: false,
    };
    latestRun.set(agentId, run);
    blocks.push({ kind: "agent", key: run.key, run });
    return run;
  };
  // A finished or interrupted run takes no more work: the evaluator of round 2, or a writer's section
  // written again after a resume, is a new card.
  const runForWork = (agentId: string): AgentRun => {
    const current = latestRun.get(agentId);
    return current == null || current.done != null || current.interrupted ? openRun(agentId) : current;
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
      if (phase === "researching" && typeof data.round === "number") round = data.round;
      // Whatever had not finished when the run stopped was cut off there; the resume starts it anew.
      if (phase === "resumed") {
        for (const run of latestRun.values()) if (run.done == null) run.interrupted = true;
      }
      if (STAGE_PHASES.has(phase)) blocks.push({ kind: "stage", key: `stage-${event.seq}`, phase, data, round });
      else blocks.push({ kind: "milestone", key: `event-${event.seq}`, event });
      continue;
    }

    if (event.type === "dr_writing_section") {
      // The post-revision copies of every section are the report itself, shown in the report tab.
      if (data.final === true || typeof data.sectionIndex !== "number") continue;
      const agentId = `writer-section-${data.sectionIndex + 1}`;
      const title = typeof data.title === "string" ? data.title : "";
      if (data.status === "writing") {
        runForWork(agentId).sectionTitle = title;
      } else if (data.status === "done" && typeof data.text === "string") {
        const run = latestRun.get(agentId) ?? openRun(agentId);
        run.steps.push({ kind: "draft", key: `event-${event.seq}`, title, text: data.text });
      }
      continue;
    }

    if (event.type === "dr_decomposed") {
      // A second split is the plan redone from the user's changes at the plan checkpoint. Runs
      // recorded before 2026-10-26 carry no flag; there the orchestrator re-emitted only in that case.
      const revisedByUser = typeof data.revisedByUser === "boolean" ? data.revisedByUser : decomposed;
      decomposed = true;
      const flagged = { ...event, data: { ...data, revisedByUser } };
      blocks.push({ kind: "milestone", key: `event-${event.seq}`, event: flagged });
      continue;
    }

    if (event.type === "dr_evaluation") {
      // Runs recorded before 2026-10-26 sent only the count; the conflicts are the ones the
      // evaluator wrote into its todo outputs, which is what the verdict was aggregated from.
      const conflicts = Array.isArray(data.conflicts)
        ? readConflicts(data.conflicts)
        : evaluatorTodos.flatMap((item) => readConflicts(asRecord(asRecord(item).output).conflicts));
      blocks.push({ kind: "milestone", key: `event-${event.seq}`, event: { ...event, data: { ...data, conflicts } } });
      continue;
    }
    if (event.type === "dr_todo_update" && data.agentId === "evaluator" && Array.isArray(data.snapshot)) {
      evaluatorTodos = data.snapshot;
    }

    if (AGENT_EVENT_TYPES.has(event.type) && typeof data.agentId === "string") {
      applyAgentEvent(event, data.agentId, { latestRun, openRun, runForWork });
      continue;
    }
    blocks.push({ kind: "milestone", key: `event-${event.seq}`, event });
  }

  for (const run of runsOf(blocks)) run.toolCounts = countTools(run.steps);
  return blocks;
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
    const fresh = current != null && current.done == null && !current.interrupted && current.steps.length === 0;
    const run = fresh ? current : runs.openRun(agentId);
    run.subQuestion = typeof data.subQuestion === "string" ? data.subQuestion : null;
    return;
  }
  if (event.type === "dr_agent_done") {
    (runs.latestRun.get(agentId) ?? runs.openRun(agentId)).done = data;
    return;
  }
  const run = runs.runForWork(agentId);
  if (event.type === "dr_todo_update") {
    run.steps.push({ kind: "todo", key, data });
    return;
  }
  const tool = typeof data.tool === "string" ? data.tool : "tool";
  if (tool === "manage_todo") return;
  const detail = typeof data.detail === "string" ? data.detail : null;
  const callId = typeof data.callId === "string" ? data.callId : null;
  // ingest_papers reports progress ("Ingested 3/10") as further events under the same tool name, as a
  // coded line in `progress`. Runs before 2026-10-27 put it in `detail` beside the calls' JSON
  // arguments, so there the only tell is that it is not JSON.
  const line = progressLineSchema.safeParse(data.progress);
  const progress = line.success
    ? line.data
    : tool === "ingest_papers" && detail != null && !detail.trimStart().startsWith("{")
      ? detail
      : null;
  if (progress != null) {
    // A step's calls, and a batch_execute's, run together, so the call reporting is not always the
    // latest step: it is the one its callId names (the latest such, as providers may reuse ids from
    // step to step), or in runs that name no call the latest call of that tool.
    const owner = run.steps.findLast(
      (step) => step.kind === "tool" && step.tool === tool && (callId == null || step.callId === callId),
    );
    if (owner?.kind === "tool") owner.progress.push(progress);
    else run.steps.push({ kind: "tool", key, tool, callId, detail: null, progress: [progress] });
    return;
  }
  run.steps.push({ kind: "tool", key, tool, callId, detail, progress: [] });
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

/** Agent ids are assigned by the orchestrator and writer: `agent-r<round>-<n>`, `writer-section-<n>`. */
export function agentRole(agentId: string): { role: AgentRole; ordinal: string | null } {
  if (agentId === "coordinator" || agentId === "evaluator" || agentId === "reviewer" || agentId === "revision") {
    return { role: agentId, ordinal: null };
  }
  if (agentId.startsWith("agent-r")) return { role: "researcher", ordinal: agentId.slice("agent-r".length) };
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
