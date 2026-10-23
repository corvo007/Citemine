/**
 * TaskRegistry — Background task management with observer pattern.
 *
 * Tasks run independently of SSE connections. SSE connections are "observers"
 * that can attach/detach without affecting the task lifecycle.
 * Only explicit cancelTask() aborts a running task.
 *
 * This enables ChatGPT-like behavior: refreshing the page doesn't cancel
 * the query — the client can reconnect and resume watching progress.
 */

import type { SseWriter } from "./SSE";
import { AbortError } from "./PipelineContext";
import type { SseEventType } from "@/Types/Query";

interface RunningTask {
  queryId: string;
  abortController: AbortController;
  observers: Set<SseWriter>;
  completed: boolean;
  /** Monotonic event counter for replay tracking */
  eventSeq: number;
  /**
   * Ring buffer of recent events for fast replay on reconnect.
   * Events older than the buffer are replayed from DB by the route handler.
   */
  recentEvents: Array<{ seq: number; event: SseEventType; data: unknown }>;
}

const tasks = new Map<string, RunningTask>();

/** Max events kept in the in-memory ring buffer per task. */
const MAX_BUFFER = 500;

/** How long a completed task stays in registry before cleanup (5 min). */
const COMPLETED_TTL_MS = 5 * 60 * 1000;

/**
 * Start a task in the background. The executor receives a broadcast SseWriter
 * and an AbortSignal. The task runs independently of any SSE connection.
 */
export function startBackgroundTask(
  queryId: string,
  executor: (write: SseWriter, signal: AbortSignal) => Promise<void>,
): AbortSignal {
  const existing = tasks.get(queryId);
  if (existing != null && !existing.completed) {
    existing.abortController.abort();
    tasks.delete(queryId);
  }

  const ac = new AbortController();
  const task: RunningTask = {
    queryId,
    abortController: ac,
    observers: new Set(),
    completed: false,
    eventSeq: 0,
    recentEvents: [],
  };
  tasks.set(queryId, task);

  // Broadcast writer: pushes to all connected observers + stores in ring buffer
  const write: SseWriter = (event, data) => {
    if (task.completed) return;
    const seq = ++task.eventSeq;
    task.recentEvents.push({ seq, event, data });
    // Trim ring buffer
    if (task.recentEvents.length > MAX_BUFFER * 2) {
      task.recentEvents = task.recentEvents.slice(-MAX_BUFFER);
    }
    // Broadcast to all connected observers (disconnected ones silently fail)
    for (const observer of task.observers) {
      try {
        observer(event, data);
      } catch {
        // Observer write failed — will be cleaned up on SSE close
      }
    }
  };

  // Run in background — never blocks the caller
  executor(write, ac.signal)
    .catch((err) => {
      if (err instanceof AbortError || (err instanceof Error && err.name === "AbortError")) return;
      // Broadcast error to connected observers
      write("error", { message: err instanceof Error ? err.message : "Unknown error" });
    })
    .finally(() => {
      task.completed = true;
      // Notify all observers that the task is done
      for (const observer of task.observers) {
        try {
          observer("done", {});
        } catch {
          /* ignore */
        }
      }
      task.observers.clear();
      // Keep task in registry briefly so late reconnectors can see it finished
      setTimeout(() => {
        if (tasks.get(queryId) === task) tasks.delete(queryId);
      }, COMPLETED_TTL_MS);
    });

  return ac.signal;
}

/**
 * Attach an SSE observer to a running task.
 *
 * Replays recent events from the in-memory ring buffer (events with seq > fromSeq),
 * then attaches for live events. The route handler is responsible for replaying
 * older state from the database before calling this.
 *
 * Pass replayBuffer=false when the caller already replayed authoritative state from the
 * database (e.g. the query reconnect route). Re-replaying the ring buffer there would
 * re-emit every buffered answer_delta tagged replay:true, and the frontend REPLACE-on-replay
 * reducer would collapse the answer to the last fragment.
 *
 * @returns true if the task exists (running or recently completed), false if unknown.
 */
export function attachObserver(queryId: string, write: SseWriter, fromSeq = 0, replayBuffer = true): boolean {
  const task = tasks.get(queryId);
  if (task == null) return false;

  // Replay buffered events the client missed
  if (replayBuffer) {
    for (const evt of task.recentEvents) {
      if (evt.seq > fromSeq) {
        const data = typeof evt.data === "object" && evt.data != null ? { ...evt.data, replay: true } : evt.data;
        write(evt.event, data);
      }
    }
  }

  if (task.completed) {
    write("done", {});
    return true;
  }

  task.observers.add(write);
  return true;
}

/** Detach an SSE observer without cancelling the task. */
export function detachObserver(queryId: string, write: SseWriter): void {
  tasks.get(queryId)?.observers.delete(write);
}

/** Explicitly cancel a running task. Returns true if the task was found and cancelled. */
export function cancelTask(queryId: string): boolean {
  const task = tasks.get(queryId);
  if (task == null || task.completed) return false;
  task.abortController.abort();
  return true;
}

/** Check if a task is currently running (not completed). */
export function isTaskRunning(queryId: string): boolean {
  const task = tasks.get(queryId);
  return task != null && !task.completed;
}

/** Check if a task exists in the registry (running or recently completed). */
export function isTaskKnown(queryId: string): boolean {
  return tasks.has(queryId);
}

/** Get all currently running task IDs. Used by orphan cleanup to avoid killing active tasks. */
export function getRunningTaskIds(): Set<string> {
  const ids = new Set<string>();
  for (const [id, task] of tasks) {
    if (!task.completed) ids.add(id);
  }
  return ids;
}
