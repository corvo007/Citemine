import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { SseEventType } from "@/Types/Query";

/** Writer function passed to query pipeline — fire-and-forget, no await needed by callers. */
export type SseWriter = (event: SseEventType, data: unknown) => void;

/**
 * Create an SSE response using Hono's built-in streamSSE helper.
 *
 * streamSSE handles chunked flushing correctly on @hono/node-server
 * (and Electron), avoiding the buffering issue with raw ReadableStream.
 */
export function createSseResponse(c: Context, handler: (write: SseWriter) => Promise<void>): Response {
  return streamSSE(c, async (stream) => {
    const write: SseWriter = (event, data) => {
      // writeSSE returns a Promise but pipeline callers treat write as sync.
      // Queue writes — backpressure is handled by the underlying writable stream.
      void stream.writeSSE({ event, data: JSON.stringify(data) });
    };

    try {
      await handler(write);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      write("error", { message });
    } finally {
      write("done", {});
    }
  });
}
