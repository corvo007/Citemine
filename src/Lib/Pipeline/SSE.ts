import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { SseEventType } from "@/Types/Query";
import { log } from "@/Lib/Logger";

/** Writer function passed to query pipeline. Live callers may fire-and-forget; replay callers can await backpressure. */
export type SseWriter = (event: SseEventType, data: unknown) => void | Promise<void>;

/** Comment heartbeat interval to keep SSE streams alive across reverse proxies (Nginx/Caddy/Tailscale). */
const SSE_HEARTBEAT_MS = 20_000;
/**
 * Safari 26–27 (WebKit bug 322545) holds back the last bytes of a large write from a streaming fetch
 * until the server writes again: a 10 MB snapshot of a running run reached the page only with the
 * next heartbeat, 16 s later in WKWebView. A comment shortly after the replay releases them.
 */
const SSE_REPLAY_NUDGE_MS = 100;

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
  setup: (write: SseWriter) => void | Promise<void>,
  onDisconnect: () => void,
): Response {
  // Disable reverse-proxy response buffering and compression transforms so events stream immediately.
  c.header("X-Accel-Buffering", "no");
  c.header("Cache-Control", "no-cache, no-transform");

  return streamSSE(c, async (stream) => {
    let writeQueue: Promise<void> = Promise.resolve();
    let disconnected = false;
    // Replay written during setup is already bounded by the task's state; the queue cap guards
    // against a stalled observer falling behind live events after setup attaches it.
    let replaying = true;
    let queuedLiveEvents = 0;
    const MAX_QUEUED_EVENTS = 500;

    // Promise that keeps the SSE stream alive until "done" or disconnect
    let releaseKeepAlive!: () => void;
    const keepAlive = new Promise<void>((resolve) => {
      releaseKeepAlive = resolve;
    });

    const disconnect = () => {
      if (disconnected) return;
      disconnected = true;
      onDisconnect();
      releaseKeepAlive();
    };

    stream.onAbort(disconnect);

    const write: SseWriter = (event, data) => {
      if (disconnected) return Promise.resolve();
      const counted = !replaying;
      if (counted) {
        if (queuedLiveEvents >= MAX_QUEUED_EVENTS) {
          log.warn({ module: "SSE" }, "Observer backpressure limit reached, detaching");
          disconnect();
          return Promise.resolve();
        }
        queuedLiveEvents++;
      }
      writeQueue = writeQueue
        .then(() => stream.writeSSE({ event, data: JSON.stringify(data) }))
        .then(() => {
          if (counted) queuedLiveEvents--;
          // "done" event signals stream should close
          if (event === "done") releaseKeepAlive();
        })
        .catch(disconnect);
      return writeQueue;
    };

    const heartbeat = setInterval(() => {
      if (disconnected) return;
      writeQueue = writeQueue
        .then(async () => {
          await stream.write(": ping\n\n");
        })
        .catch(disconnect);
    }, SSE_HEARTBEAT_MS);
    heartbeat.unref();
    let nudge: NodeJS.Timeout | undefined;
    let ended = false;

    try {
      // Setup: replay events + attach to live task
      await setup(write);
      replaying = false;
      // If the client disconnected before setup attached the observer, detach again so no dead
      // writer remains registered until the task ends.
      if (disconnected) onDisconnect();
      // Timed from when the replay is written: a comment right behind it is read with it and releases nothing.
      void writeQueue.then(() => {
        if (ended || disconnected) return;
        nudge = setTimeout(() => {
          if (ended || disconnected) return;
          writeQueue = writeQueue
            .then(async () => {
              await stream.write(": replayed\n\n");
            })
            .catch(disconnect);
        }, SSE_REPLAY_NUDGE_MS);
        nudge.unref();
      });

      // Keep alive until task completes or client disconnects
      await keepAlive;

      // Drain any remaining writes
      await writeQueue.catch(() => {});
    } finally {
      ended = true;
      clearInterval(heartbeat);
      clearTimeout(nudge);
    }
  });
}
