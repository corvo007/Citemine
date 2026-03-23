import type { RuntimeSettings } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import type { ProgressReporter } from "@/Lib/ProgressReporter";
import { createProgressReporter, nullReporter } from "@/Lib/ProgressReporter";

/** Thrown when the pipeline detects an abort signal. */
export class AbortError extends Error {
  constructor() {
    super("Pipeline aborted");
    this.name = "AbortError";
  }
}

/** Behavior contract for orchestration cross-cutting concerns (SSE, timing, abort, progress). */
export interface PipelineContext {
  readonly queryId: string;
  readonly libraryId: string;
  readonly settings: Readonly<RuntimeSettings>;
  readonly signal?: AbortSignal;
  readonly startedAt: number;

  write: SseWriter;
  /** Unified progress reporter for logging and SSE */
  progress: ProgressReporter;

  /** @deprecated Use ctx.progress.stage() instead */
  updateStep(step: string, detail: string): void;
  checkAbort(): void;

  startTimer(name: string): void;
  stopTimer(name: string): number;
  getTimings(): Record<string, number>;
}

/** Create a PipelineContext from minimal options. */
export function createPipelineContext(opts: {
  queryId: string;
  libraryId: string;
  settings: Readonly<RuntimeSettings>;
  write: SseWriter;
  signal?: AbortSignal;
  /** Optional progress level for SSE (default: "stage") */
  sseProgressLevel?: "request" | "stage" | "paper" | "tool" | "provider";
}): PipelineContext {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};
  const timerStarts: Record<string, number> = {};

  // Create progress reporter that pushes to SSE
  const progress = createProgressReporter({
    sseWriter: opts.write,
    sseLevel: opts.sseProgressLevel ?? "stage",
    logDetailLevel: "paper",
  });

  return {
    queryId: opts.queryId,
    libraryId: opts.libraryId,
    settings: opts.settings,
    signal: opts.signal,
    startedAt,
    write: opts.write,
    progress,

    updateStep(step: string, detail: string) {
      // Legacy: also push status event for backward compatibility
      opts.write("status", { step, detail, elapsedMs: Date.now() - startedAt });
      // New: also report via progress
      progress.stage(step, "progress", detail);
    },

    checkAbort() {
      if (opts.signal != null && opts.signal.aborted) throw new AbortError();
    },

    startTimer(name: string) {
      timerStarts[name] = Date.now();
    },

    stopTimer(name: string): number {
      const start = timerStarts[name];
      if (start == null) throw new Error(`Timer "${name}" was never started`);
      const elapsed = Date.now() - start;
      timings[name] = elapsed;
      delete timerStarts[name];
      return elapsed;
    },

    getTimings() {
      return { ...timings };
    },
  };
}

/** Create a minimal context without SSE (for background operations) */
export function createBackgroundContext(opts: {
  queryId: string;
  libraryId: string;
  settings: Readonly<RuntimeSettings>;
  signal?: AbortSignal;
}): Omit<PipelineContext, "write"> {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};
  const timerStarts: Record<string, number> = {};

  return {
    queryId: opts.queryId,
    libraryId: opts.libraryId,
    settings: opts.settings,
    signal: opts.signal,
    startedAt,
    progress: nullReporter,

    updateStep() {
      // No-op for background context
    },

    checkAbort() {
      if (opts.signal != null && opts.signal.aborted) throw new AbortError();
    },

    startTimer(name: string) {
      timerStarts[name] = Date.now();
    },

    stopTimer(name: string): number {
      const start = timerStarts[name];
      if (start == null) throw new Error(`Timer "${name}" was never started`);
      const elapsed = Date.now() - start;
      timings[name] = elapsed;
      delete timerStarts[name];
      return elapsed;
    },

    getTimings() {
      return { ...timings };
    },
  };
}
