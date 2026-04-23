import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { SseEventType } from "@/Types/Query";
import { log } from "@/Lib/Logger";

/** Writer function passed to query pipeline — queued internally, no await needed by callers. */
export type SseWriter = (event: SseEventType, data: unknown) => void;

/** Abort reason set when the SSE write fails (network error, not user cancel) */
export const SSE_WRITE_ERROR = "sse_write_error";

/**
 * Create an SSE response that is tied to a task's lifecycle.
 *
 * When the client disconnects, the task is aborted.
 * Used for short-lived operations that don't need reconnection.
 *
 * @deprecated For queries, use createObserverSseResponse instead.
 */
export function createSseResponse(
  c: Context,
  handler: (write: SseWriter, signal: AbortSignal) => Promise<void>,
): Response {
  return streamSSE(c, async (stream) => {
    let writeQueue: Promise<void> = Promise.resolve();
    let disconnected = false;
    let queuedEvents = 0;
    const MAX_QUEUED_EVENTS = 500;
    const ac = new AbortController();
    stream.onAbort(() => {
      disconnected = true;
      ac.abort();
    });

    const write: SseWriter = (event, data) => {
      if (disconnected || ac.signal.aborted) return;
      if (queuedEvents >= MAX_QUEUED_EVENTS) {
        log.warn({ module: "SSE" }, `Backpressure limit reached (${MAX_QUEUED_EVENTS} queued events), aborting`);
        disconnected = true;
        ac.abort(SSE_WRITE_ERROR);
        return;
      }
      queuedEvents++;
      writeQueue = writeQueue
        .then(() => stream.writeSSE({ event, data: JSON.stringify(data) }))
        .then(() => {
          queuedEvents--;
        })
        .catch(() => {
          disconnected = true;
          ac.abort(SSE_WRITE_ERROR);
        });
    };

    try {
      await handler(write, ac.signal);
    } catch (err) {
      if (ac.signal.aborted) return; // client disconnected — don't send error
      const message = err instanceof Error ? err.message : "Unknown error";
      write("error", { message });
    } finally {
      // Drain the write queue before sending done
      await writeQueue.catch(() => {});
      if (!ac.signal.aborted) {
        write("done", {});
        await writeQueue.catch(() => {});
      }
    }
  });
}

/**
 * Create an SSE response that acts as an observer of a background task.
 *
 * Unlike createSseResponse, disconnecting the client does NOT abort the task.
 * The onDisconnect callback is invoked instead (typically to detach the observer).
 *
 * The setup callback receives a SseWriter and should:
 * 1. Replay any persisted state from the database
 * 2. Attach the write function as a live observer via TaskRegistry
 *
 * The SSE stream stays alive until either:
 * - The task broadcasts a "done" event through write
 * - The client disconnects
 */
export function createObserverSseResponse(
  c: Context,
  setup: (write: SseWriter) => void,
  onDisconnect: () => void,
): Response {
  return streamSSE(c, async (stream) => {
    let writeQueue: Promise<void> = Promise.resolve();
    let disconnected = false;
    let queuedEvents = 0;
    const MAX_QUEUED_EVENTS = 500;

    // Promise that keeps the SSE stream alive until "done" or disconnect
    let releaseKeepAlive!: () => void;
    const keepAlive = new Promise<void>((resolve) => {
      releaseKeepAlive = resolve;
    });

    stream.onAbort(() => {
      if (disconnected) return;
      disconnected = true;
      onDisconnect();
      releaseKeepAlive();
    });

    const write: SseWriter = (event, data) => {
      if (disconnected) return;
      if (queuedEvents >= MAX_QUEUED_EVENTS) {
        log.warn({ module: "SSE" }, "Observer backpressure limit reached, detaching");
        disconnected = true;
        onDisconnect();
        releaseKeepAlive();
        return;
      }
      queuedEvents++;
      writeQueue = writeQueue
        .then(() => stream.writeSSE({ event, data: JSON.stringify(data) }))
        .then(() => {
          queuedEvents--;
          // "done" event signals stream should close
          if (event === "done") releaseKeepAlive();
        })
        .catch(() => {
          disconnected = true;
          onDisconnect();
          releaseKeepAlive();
        });
    };

    // Setup: replay events + attach to live task
    setup(write);

    // Keep alive until task completes or client disconnects
    await keepAlive;

    // Drain any remaining writes
    await writeQueue.catch(() => {});
  });
}
