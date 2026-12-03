import { z } from "zod";
import { db } from "@/DB/Client";
import { drEvents } from "@/DB/Schema";
import { eq, gt, gte, and, desc, inArray, max, or, sql } from "drizzle-orm";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { splitToolCallMarkup } from "@/Lib/Models/ToolCallMarkup";
import type { SseEventType } from "@/Types/Query";
import type { AgentLoopStats } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { track } from "@/Lib/Telemetry/Telemetry";
import type { EventProperties } from "@/Types/Telemetry";

/** A running run's last seq and its agents' summed stats, read back from its stored events when absent. */
const seqCounters = new Map<string, number>();
const cumulativeStats = new Map<string, DrCumulativeStats>();

const drCumulativeStatsSchema = z.object({
  agentsCompleted: z.number(),
  steps: z.number(),
  toolCalls: z.number(),
  totalInputTokens: z.number(),
  totalOutputTokens: z.number(),
  cachedInputTokens: z.number(),
  cacheCreationTokens: z.number(),
  totalDurationMs: z.number(),
  peakUtilization: z.number().nullable(),
  estimatedCost: z.number().nullable(),
});
type DrCumulativeStats = z.infer<typeof drCumulativeStatsSchema>;
const storedStatsEventSchema = z.object({ stats: drCumulativeStatsSchema });

const EMPTY_CUMULATIVE_STATS: DrCumulativeStats = {
  agentsCompleted: 0,
  steps: 0,
  toolCalls: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  totalDurationMs: 0,
  peakUtilization: null,
  estimatedCost: null,
};

function nextSeq(queryId: string): number {
  let current = seqCounters.get(queryId);
  if (current == null) {
    const row = db
      .select({ maxSeq: max(drEvents.seq) })
      .from(drEvents)
      .where(eq(drEvents.queryId, queryId))
      .get();
    current = row?.maxSeq ?? 0;
  }
  const next = current + 1;
  seqCounters.set(queryId, next);
  return next;
}

/** Drop a run's in-memory counters once it stops; a resume reads both back from its stored events. */
export function releaseDrRunCounters(queryId: string): void {
  seqCounters.delete(queryId);
  cumulativeStats.delete(queryId);
}

/** Insert a single event and return its seq number. */
export function insertDrEvent(queryId: string, eventType: string, data: unknown): number {
  const seq = nextSeq(queryId);
  db.insert(drEvents)
    .values({ queryId, seq, eventType, data: JSON.stringify(data) })
    .run();
  return seq;
}

/**
 * Fetch events for a query, optionally after a given seq (for incremental polling). With `allBuffered`,
 * the buffered rows (agents' text and reasoning, the report delta) come back whatever their seq: the
 * live stream sent them as unnumbered chunks, so a page that has every event up to `afterSeq` cannot
 * tell which of them it has.
 */
export function getDrEvents(
  queryId: string,
  afterSeq?: number,
  options: { allBuffered?: boolean } = {},
): Array<{ seq: number; eventType: string; data: string; createdAt: string | null }> {
  const later = gt(drEvents.seq, afterSeq ?? 0);
  const where =
    afterSeq != null
      ? and(
          eq(drEvents.queryId, queryId),
          options.allBuffered === true ? or(later, inArray(drEvents.eventType, [...BUFFERED_TYPES])) : later,
        )
      : eq(drEvents.queryId, queryId);

  return db
    .select({
      seq: drEvents.seq,
      eventType: drEvents.eventType,
      data: drEvents.data,
      createdAt: drEvents.createdAt,
    })
    .from(drEvents)
    .where(where)
    .orderBy(drEvents.seq)
    .all();
}

/** Get the last event of a specific type. */
export function getLastDrEvent(
  queryId: string,
  eventType: string,
): { seq: number; eventType: string; data: string; createdAt: string | null } | undefined {
  return db
    .select({
      seq: drEvents.seq,
      eventType: drEvents.eventType,
      data: drEvents.data,
      createdAt: drEvents.createdAt,
    })
    .from(drEvents)
    .where(and(eq(drEvents.queryId, queryId), eq(drEvents.eventType, eventType)))
    .orderBy(desc(drEvents.seq))
    .limit(1)
    .get();
}

/**
 * Seconds from the start of the run's last stretch (its first event, or its latest resume) to its
 * latest event: the work of a stretch that its process did not live to add to the run's duration.
 */
export function lastStretchSeconds(queryId: string): number {
  const resumedAt = db
    .select({ seq: max(drEvents.seq) })
    .from(drEvents)
    .where(
      and(
        eq(drEvents.queryId, queryId),
        eq(drEvents.eventType, "dr_progress"),
        sql`json_extract(${drEvents.data}, '$.phase') = 'resumed'`,
      ),
    )
    .get()?.seq;
  const row = db
    .select({
      seconds: sql<
        number | null
      >`(julianday(max(${drEvents.createdAt})) - julianday(min(${drEvents.createdAt}))) * 86400`,
    })
    .from(drEvents)
    .where(and(eq(drEvents.queryId, queryId), gte(drEvents.seq, resumedAt ?? 0)))
    .get();
  return row?.seconds ?? 0;
}

/**
 * The run's estimated LLM cost: every agent's own estimate, summed from the log, so a run resumed
 * after a restart still counts the agents before it. Null when no agent reported one.
 */
export function sumAgentCost(queryId: string): number | null {
  const row = db
    .select({ total: sql<number | null>`sum(json_extract(${drEvents.data}, '$.stats.estimatedCost'))` })
    .from(drEvents)
    .where(and(eq(drEvents.queryId, queryId), eq(drEvents.eventType, "dr_agent_done")))
    .get();
  return row?.total ?? null;
}

/**
 * High-frequency events are buffered per agent and flushed as one aggregate DB row per LLM call.
 * Live SSE chunks remain real-time; persisted replay receives the aggregate row.
 */
const BUFFERED_TYPES = new Set(["dr_agent_text", "dr_agent_thinking", "answer_delta"]);

export interface DrEventEmitter {
  /**
   * Emit an event: SSE push plus DB insert, immediate or buffered. `stored` is what the row keeps when
   * it differs from what the page is sent (the report's facts keep passage ids; replay reads them back).
   */
  (eventType: SseEventType, data: unknown, stored?: unknown): void;
  /** Persist one agent's buffered text and thinking, or every buffer when no agent is given. */
  flush(agentId?: string): void;
}

interface BufferedText {
  eventType: SseEventType;
  agentId: string | undefined;
  text: string;
  /** The text is an agent's summary step, its handoff to the next agent. */
  summary: boolean;
}

export function createDrEventEmitter(queryId: string, write: SseWriter): DrEventEmitter {
  // One emitter serves every agent of a run, and researchers stream in parallel: buffers are kept
  // per agent so each persisted row is one agent's text and says whose it is.
  const buffers = new Map<string, BufferedText>();

  const emitPersisted = (eventType: SseEventType, data: unknown, stored: unknown = data): void => {
    const seq = insertDrEvent(queryId, eventType, stored);
    write(eventType, attachSeqAndTime(data, seq));
    trackDrEvent(queryId, seq, eventType, getRecord(data));
  };

  const emitter: DrEventEmitter = (eventType: SseEventType, data: unknown, stored?: unknown) => {
    if (BUFFERED_TYPES.has(eventType)) {
      write(eventType, data);
      const record = getRecord(data);
      const text = typeof record?.["text"] === "string" ? record["text"] : "";
      const agentId = typeof record?.["agentId"] === "string" ? record["agentId"] : undefined;
      const key = `${eventType}:${agentId ?? ""}`;
      // A buffer holds one LLM call's chunks, so the first chunk's marker holds for all of them.
      const buffer = buffers.get(key) ?? { eventType, agentId, text: "", summary: record?.["summary"] === true };
      buffer.text += text;
      buffers.set(key, buffer);
      return;
    }

    emitPersisted(eventType, data, stored);

    const status = deriveAgentStatus(eventType, data);
    if (status != null) emitPersisted("dr_agent_status", status);

    const stats = extractStats(data);
    if (eventType === "dr_agent_done" && stats != null) {
      emitPersisted("dr_progress", { phase: "stats", stats: addCumulativeStats(queryId, stats) });
    }
  };

  emitter.flush = (agentId?: string) => {
    for (const [key, buffer] of buffers) {
      if (agentId != null && buffer.agentId !== agentId) continue;
      // Tool-call markup is transport, not the agent's text: a stored note keeps only the text
      // (docs/plans/2026-10-24-dr-fix-tracker.md W-21). The live stream has already shown it.
      const text = buffer.eventType === "dr_agent_text" ? splitToolCallMarkup(buffer.text).text : buffer.text;
      if (text.length > 0) {
        const owner = buffer.agentId != null ? { agentId: buffer.agentId } : {};
        const marker = buffer.summary ? { summary: true } : {};
        insertDrEvent(queryId, buffer.eventType, { ...owner, text, ...marker });
      }
      buffers.delete(key);
    }
  };

  return emitter;
}

/**
 * Each persisted Deep Research event as a `dr_event`: its type and its top-level text, number and boolean
 * fields (agent, tool, sub-question, scores, counts), with lists of strings kept as lists. Nested payloads
 * are in the run file, which carries the whole event log.
 */
function trackDrEvent(
  queryId: string,
  seq: number,
  eventType: SseEventType,
  record: Record<string, unknown> | null,
): void {
  const properties: EventProperties = { query_id: queryId, seq, type: eventType };
  for (const [key, value] of Object.entries(record ?? {})) {
    const name = `d_${snake(key)}`.slice(0, 64);
    // Produced text (the report, agents' notes, writing material) goes only with feedback: its length here.
    if (typeof value === "string" && (TEXT_EVENT_TYPES.has(eventType) || TEXT_FIELDS.has(key))) {
      properties[`${name}_chars`.slice(0, 64)] = value.length;
      continue;
    }
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
      properties[name] = value;
    } else if (Array.isArray(value)) {
      const scalars = value.filter(
        (item): item is string | number => typeof item === "string" || typeof item === "number",
      );
      if (scalars.length === value.length) properties[name] = scalars;
    } else if (typeof value === "object") {
      // One level down, the numbers and flags: a stats or scores object becomes d_stats_tool_calls, …
      for (const [inner, innerValue] of Object.entries(value)) {
        if (typeof innerValue === "number" || typeof innerValue === "boolean") {
          properties[`${name}_${snake(inner)}`.slice(0, 64)] = innerValue;
        }
      }
    }
  }
  track("dr_event", properties);
}

/** Events whose strings are produced text; and fields that hold it in any event. */
const TEXT_EVENT_TYPES = new Set(["answer", "answer_delta", "dr_agent_text", "dr_agent_thinking", "dr_writing_facts"]);
const TEXT_FIELDS = new Set(["text", "content", "answer", "report", "summary", "markdown"]);

function snake(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");
}

/** A persisted event as the client sees it: its seq, and when it happened (epoch ms), which times the run. */
function attachSeqAndTime(data: unknown, seq: number): unknown {
  const at = Date.now();
  if (typeof data === "object" && data != null && !Array.isArray(data)) {
    return { ...(data as Record<string, unknown>), seq, at };
  }
  return { value: data, seq, at };
}

function getRecord(data: unknown): Record<string, unknown> | null {
  return typeof data === "object" && data != null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
}

function deriveAgentStatus(eventType: SseEventType, data: unknown): Record<string, unknown> | null {
  const record = getRecord(data);
  if (record == null) return null;
  const agentId = record["agentId"];
  if (typeof agentId !== "string" || agentId.length === 0) return null;

  if (eventType === "dr_agent_start") {
    return {
      agentId,
      status: "running",
      ...(typeof record["subQuestion"] === "string" ? { subQuestion: record["subQuestion"] } : {}),
    };
  }
  if (eventType === "dr_agent_tool") {
    return {
      agentId,
      status: "tool",
      ...(typeof record["tool"] === "string" ? { tool: record["tool"] } : {}),
    };
  }
  if (eventType === "dr_agent_done") {
    return {
      agentId,
      status: "done",
      ...(record["stats"] != null ? { stats: record["stats"] } : {}),
    };
  }
  if (eventType === "dr_agent_failed") return { agentId, status: "failed" };
  return null;
}

function extractStats(data: unknown): AgentLoopStats | null {
  const record = getRecord(data);
  const stats = getRecord(record?.["stats"]);
  if (stats == null) return null;
  return stats as unknown as AgentLoopStats;
}

/** The run's stats as its last stats event left them: a resumed run counts the agents before it. */
function storedCumulativeStats(queryId: string): DrCumulativeStats {
  const row = db
    .select({ data: drEvents.data })
    .from(drEvents)
    .where(
      and(
        eq(drEvents.queryId, queryId),
        eq(drEvents.eventType, "dr_progress"),
        sql`json_extract(${drEvents.data}, '$.phase') = 'stats'`,
      ),
    )
    .orderBy(desc(drEvents.seq))
    .limit(1)
    .get();
  return row != null ? storedStatsEventSchema.parse(JSON.parse(row.data)).stats : { ...EMPTY_CUMULATIVE_STATS };
}

function addCumulativeStats(queryId: string, stats: AgentLoopStats): DrCumulativeStats {
  const current = cumulativeStats.get(queryId) ?? storedCumulativeStats(queryId);
  const next: DrCumulativeStats = {
    agentsCompleted: current.agentsCompleted + 1,
    steps: current.steps + stats.steps,
    toolCalls: current.toolCalls + stats.toolCalls,
    totalInputTokens: current.totalInputTokens + stats.totalInputTokens,
    totalOutputTokens: current.totalOutputTokens + stats.totalOutputTokens,
    cachedInputTokens: current.cachedInputTokens + stats.cachedInputTokens,
    cacheCreationTokens: current.cacheCreationTokens + stats.cacheCreationTokens,
    totalDurationMs: current.totalDurationMs + stats.totalDurationMs,
    peakUtilization:
      stats.peakUtilization == null
        ? current.peakUtilization
        : current.peakUtilization == null
          ? stats.peakUtilization
          : Math.max(current.peakUtilization, stats.peakUtilization),
    estimatedCost:
      stats.estimatedCost == null ? current.estimatedCost : (current.estimatedCost ?? 0) + stats.estimatedCost,
  };
  cumulativeStats.set(queryId, next);
  return { ...next };
}
