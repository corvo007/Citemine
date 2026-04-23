import { db } from "@/DB/Client";
import { drEvents } from "@/DB/Schema";
import { eq, gt, and, desc, max } from "drizzle-orm";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { SseEventType } from "@/Types/Query";

// ── Per-query seq counters (recovered from DB on cache miss) ─

const seqCounters = new Map<string, number>();

function nextSeq(queryId: string): number {
  let current = seqCounters.get(queryId);
  if (current == null) {
    // Recover from DB on first access (handles process restart)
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

// ── Repository Functions ───────────────────────────────────

/** Insert a single event and return its seq number. */
export function insertDrEvent(queryId: string, eventType: string, data: unknown): number {
  const seq = nextSeq(queryId);
  db.insert(drEvents)
    .values({ queryId, seq, eventType, data: JSON.stringify(data) })
    .run();
  return seq;
}

/** Fetch events for a query, optionally after a given seq (for incremental polling). */
export function getDrEvents(
  queryId: string,
  afterSeq?: number,
): Array<{ seq: number; eventType: string; data: string; createdAt: string | null }> {
  const where =
    afterSeq != null ? and(eq(drEvents.queryId, queryId), gt(drEvents.seq, afterSeq)) : eq(drEvents.queryId, queryId);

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

/** Get the last event of a specific type (e.g. "todo_update" for latest snapshot). */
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

// ── Emitter Factory ────────────────────────────────────────

/**
 * High-frequency events (thinking chunks, answer deltas) are buffered per step
 * and flushed as a single aggregated DB row. SSE push is still real-time.
 *
 * Other events are written to DB immediately.
 */
const BUFFERED_TYPES = new Set(["dr_agent_thinking", "dr_agent_reasoning", "answer_delta"]);

export interface DrEventEmitter {
  /** Emit an event: SSE push (real-time) + DB insert (immediate or buffered). */
  (eventType: SseEventType, data: unknown): void;
  /** Flush buffered thinking/delta events to DB. Call at end of each agent step. */
  flush(): void;
}

export function createDrEventEmitter(queryId: string, write: SseWriter): DrEventEmitter {
  // Buffers: eventType → accumulated text chunks
  const buffers = new Map<string, string>();

  const emitter: DrEventEmitter = (eventType: SseEventType, data: unknown) => {
    // Always push SSE in real-time
    write(eventType, data);

    // Buffer high-frequency text events
    if (BUFFERED_TYPES.has(eventType)) {
      const text = typeof data === "object" && data != null && "text" in data ? (data as { text: string }).text : "";
      buffers.set(eventType, (buffers.get(eventType) ?? "") + text);
      return;
    }

    // Immediate DB write for all other events
    insertDrEvent(queryId, eventType, data);
  };

  emitter.flush = () => {
    for (const [eventType, text] of buffers) {
      if (text.length > 0) {
        insertDrEvent(queryId, eventType, { text });
      }
    }
    buffers.clear();
  };

  return emitter;
}
