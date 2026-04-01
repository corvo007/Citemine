import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { SseEventType } from "@/Types/Query";

/** Writer function passed to query pipeline — queued internally, no await needed by callers. */
export type SseWriter = (event: SseEventType, data: unknown) => void;

/** Abort reason set when the SSE write fails (network error, not user cancel) */
export const SSE_WRITE_ERROR = "sse_write_error";

/**
 * Create an SSE response using Hono's built-in streamSSE helper.
 *
 * streamSSE handles chunked flushing correctly on @hono/node-server
 * (and Electron), avoiding the buffering issue with raw ReadableStream.
 *
 * Exposes an AbortSignal to the handler so long-running operations
 * can detect client disconnect and exit early.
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
        console.warn(`[SSE] Backpressure limit reached (${MAX_QUEUED_EVENTS} queued events), aborting`);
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
