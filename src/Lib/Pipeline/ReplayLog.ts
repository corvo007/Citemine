import { z } from "zod";
import type { SseEventType } from "@/Types/Sse";

/** One event a task wrote, kept to bring an observer that attaches later to the task's current state. */
export interface ReplayEvent {
  event: SseEventType;
  data: unknown;
}

const deltaSchema = z.object({ text: z.string() }).strict();
const progressSubjectSchema = z
  .object({
    level: z.string().optional(),
    workId: z.string().optional(),
    stage: z.string().optional(),
    toolName: z.string().optional(),
    provider: z.string().optional(),
  })
  .passthrough();

/** What a progress line reports on: a paper, a stage, a tool, a provider, or the task as a whole. */
function progressSubject(data: unknown): string | null {
  const parsed = progressSubjectSchema.safeParse(data);
  if (!parsed.success) return null;
  const { level, workId, stage, toolName, provider } = parsed.data;
  return `${level ?? ""}:${workId ?? stage ?? toolName ?? provider ?? ""}`;
}

/**
 * Compacted per-task event log for late-attaching SSE observers, keeping the log bounded by the
 * state it rebuilds rather than raw event count:
 * - consecutive `answer_delta` fragments merge into a single event holding the accumulated text;
 * - a `progress` line replaces any earlier line on the same subject and moves to the end, matching
 *   each reader's latest-per-subject, most-recently-updated-last ordering.
 * Every other event is kept in order with no count-based trimming, so an observer that attaches
 * after any number of events rebuilds the same state as a page that never disconnected.
 */
export class ReplayLog {
  private readonly entries = new Map<string | number, ReplayEvent>();
  private seq = 0;
  private lastKey: string | number | null = null;

  append(event: SseEventType, data: unknown): void {
    if (event === "answer_delta" && this.lastKey != null) {
      const last = this.entries.get(this.lastKey);
      if (last?.event === "answer_delta") {
        const previous = deltaSchema.safeParse(last.data);
        const next = deltaSchema.safeParse(data);
        if (previous.success && next.success) {
          // A new object: the replaced one may still be queued, unserialized, for a live observer.
          this.entries.set(this.lastKey, { event, data: { text: previous.data.text + next.data.text } });
          return;
        }
      }
    }
    if (event === "progress") {
      const subject = progressSubject(data);
      if (subject != null) {
        // Delete before set so JS Map moves the subject to the end (most recently updated last).
        this.entries.delete(subject);
        this.entries.set(subject, { event, data });
        this.lastKey = subject;
        return;
      }
    }
    const key = this.seq++;
    this.entries.set(key, { event, data });
    this.lastKey = key;
  }

  events(): IterableIterator<ReplayEvent> {
    return this.entries.values();
  }
}
