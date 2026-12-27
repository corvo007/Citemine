import { daemonFetch } from "@/Lib/Server/DaemonClient";

/** Aborted on Ctrl+C; long-running commands pass its signal to their requests. */
export const globalAbort = new AbortController();
/** Track active background task so Ctrl+C can cancel it in the daemon */
let activeCancel: { taskId: string; path: string } | undefined;

/** Record (or clear) the daemon task Ctrl+C should cancel. */
export function setActiveCancel(task: { taskId: string; path: string } | undefined): void {
  activeCancel = task;
}

/** On Ctrl+C: abort local work, cancel the tracked daemon task, and exit if nothing else does. */
export function installSigintCancel(): void {
  process.on("SIGINT", () => {
    globalAbort.abort();
    if (activeCancel != null) {
      const { taskId, path } = activeCancel;
      daemonFetch(`${path}/${taskId}/cancel`, { method: "POST" }).catch(() => {});
      activeCancel = undefined;
    }
    setTimeout(() => process.exit(130), 2000).unref();
  });
}
