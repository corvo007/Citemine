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
import { ReplayLog } from "./ReplayLog";
import { isApiError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { log, runWithLogContext } from "@/Lib/Logger";

interface RunningTask {
  queryId: string;
  abortController: AbortController;
  observers: Set<SseWriter>;
  completed: boolean;
  settled: Promise<void>;
  resolveSettled: () => void;
  /** Whether replayLog is kept (TaskOptions.buffer). */
  buffered: boolean;
  /** Compacted log of task events, replayed to an observer that attaches later. */
  replayLog: ReplayLog;
}

export interface TaskOptions {
  /** Attached before the task's first event: the response that starts the task. */
  observer?: SseWriter;
  /**
   * Keep a compacted event log for observers that attach later (the default). A query run stores
   * what it shows as it goes and its stream route replays that, so it keeps none.
   */
  buffer?: boolean;
  /**
   * Called once when the task ends, with what it threw (undefined when it finished, an AbortError when
   * cancelled) and its run time. For reporting only: it cannot change the outcome.
   */
  onSettled?: (error: unknown, durationMs: number) => void;
}

const tasks = new Map<string, RunningTask>();

/** How long a completed task stays in registry before cleanup (5 min). */
const COMPLETED_TTL_MS = 5 * 60 * 1000;

/**
 * Start a task in the background. The executor receives a broadcast SseWriter
 * and an AbortSignal. The task runs independently of any SSE connection.
 */
export function startBackgroundTask(
  queryId: string,
  executor: (write: SseWriter, signal: AbortSignal) => Promise<void>,
  options: TaskOptions = {},
): AbortSignal {
  const existing = tasks.get(queryId);
  if (existing != null && !existing.completed) {
    existing.abortController.abort();
    tasks.delete(queryId);
  }

  const ac = new AbortController();
  let resolveSettled: () => void = () => undefined;
  const settled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });
  const task: RunningTask = {
    queryId,
    abortController: ac,
    observers: new Set(options.observer != null ? [options.observer] : []),
    completed: false,
    settled,
    resolveSettled,
    buffered: options.buffer !== false,
    replayLog: new ReplayLog(),
  };
  tasks.set(queryId, task);
  // An executor that sends its own error event (with fields of its own) is not reported twice.
  let errorSent = false;

  // Broadcast writer: pushes to all connected observers + compacts into replayLog
  const write: SseWriter = (event, data) => {
    if (task.completed) return;
    if (event === "error") errorSent = true;
    if (task.buffered) {
      task.replayLog.append(event, data);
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
  const startedAt = Date.now();
  // A task stopped by cancelTask may return normally (it records the cancellation itself).
  let thrown: unknown;
  runWithLogContext({ taskId: queryId }, () => executor(write, ac.signal))
    .catch((err) => {
      thrown = err;
      if (err instanceof AbortError || (err instanceof Error && err.name === "AbortError") || errorSent) return;
      // Broadcast error to connected observers. The code (e.g. AUTH_ERROR for a rejected API key) lets
      // the page say what to do instead of showing the provider's raw reply.
      write("error", {
        message: errorText(err),
        ...(isApiError(err) ? { code: err.code } : {}),
      });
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
      // Reported on the next turn, after `done` has left: a long Deep Research run's run file takes a few
      // hundred milliseconds to build, which the page would otherwise wait for.
      const onSettled = options.onSettled;
      if (onSettled != null) {
        const outcome = thrown ?? (ac.signal.aborted ? new AbortError() : undefined);
        const durationMs = Date.now() - startedAt;
        setImmediate(() => {
          try {
            onSettled(outcome, durationMs);
          } catch (err) {
            log.warn(
              { module: "TaskRegistry", taskId: queryId, err, error: errorText(err) },
              `Task outcome reporting failed: ${errorText(err)}`,
            );
          } finally {
            task.resolveSettled();
          }
        });
      } else {
        task.resolveSettled();
      }
      // Keep task in registry briefly so late reconnectors can see it finished; never hold the process open
      setTimeout(() => {
        if (tasks.get(queryId) === task) tasks.delete(queryId);
      }, COMPLETED_TTL_MS).unref();
    });

  return ac.signal;
}

/**
 * Run an async operation while tracking it in TaskRegistry (no SSE buffer).
 * Keeps synchronous HTTP endpoints visible to getRunningTaskIds(), cancelTask(),
 * IdleClock, /shutdown/idle, and cancelAllTasksAndWait().
 */
export function runTrackedTask<T>(
  taskId: string,
  executor: (signal: AbortSignal) => Promise<T>,
  options: { onSettled?: TaskOptions["onSettled"] } = {},
): Promise<T> {
  let hasResult = false;
  let resultValue: T;
  let hasError = false;
  let caughtError: unknown;
  return new Promise<T>((resolve, reject) => {
    startBackgroundTask(
      taskId,
      async (_write, signal) => {
        try {
          resultValue = await executor(signal);
          hasResult = true;
        } catch (err) {
          caughtError = err;
          hasError = true;
          throw err;
        }
      },
      {
        buffer: false,
        onSettled: (err, durationMs) => {
          try {
            options.onSettled?.(err, durationMs);
          } finally {
            if (hasError) reject(caughtError);
            else if (hasResult) resolve(resultValue);
            else reject(err ?? new Error(`Tracked task ${taskId} settled without a result`));
          }
        },
      },
    );
  });
}

/**
 * Attach an SSE observer to a running task.
 *
 * Replays the task's compacted event log, then attaches for live events.
 * A query run keeps no buffer (TaskOptions.buffer): its route replays the run's stored state before
 * calling this, which re-replaying a buffer would repeat (every answer_delta tagged replay:true, which
 * the frontend's REPLACE-on-replay reducer would collapse to the last fragment).
 *
 * @returns true if the task exists (running or recently completed), false if unknown.
 */
export function attachObserver(queryId: string, write: SseWriter): boolean {
  const task = tasks.get(queryId);
  if (task == null) return false;

  // Replay compacted events the client missed
  for (const evt of task.replayLog.events()) {
    const data = typeof evt.data === "object" && evt.data != null ? { ...evt.data, replay: true } : evt.data;
    write(evt.event, data);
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

/**
 * Cancel all running tasks during daemon shutdown and wait briefly for their `onSettled`
 * telemetry/DB persistence hooks to complete before shutting down native workers and telemetry.
 */
export async function cancelAllTasksAndWait(timeoutMs = 2_500): Promise<void> {
  const active = [...tasks.values()];
  if (active.length === 0) return;
  for (const task of active) {
    if (!task.completed) task.abortController.abort();
  }
  await Promise.race([
    Promise.allSettled(active.map((task) => task.settled)),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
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
