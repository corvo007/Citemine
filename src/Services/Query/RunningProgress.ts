import type { QueryProgress, StatusStep } from "@/Types/Query";

/**
 * The progress of each quick search running in this process, which its executor updates in place.
 * Stage events are not stored, so a page that joins a running search reads the current step here
 * instead of showing no step until the next stage begins.
 */
const running = new Map<string, QueryProgress>();

/** Follow a run's progress until the returned function is called (when the run ends). */
export function trackQueryProgress(progress: QueryProgress): () => void {
  running.set(progress.queryId, progress);
  return () => {
    if (running.get(progress.queryId) === progress) running.delete(progress.queryId);
  };
}

/** The pipeline step a running search is at; null when none runs here or it has not reached one. */
export function runningQueryStep(queryId: string): StatusStep | null {
  const step = running.get(queryId)?.step;
  return step == null || step === "init" ? null : step;
}
