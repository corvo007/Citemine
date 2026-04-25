import type { RuntimeSettings } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { ProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { runWithLogContext } from "@/Lib/Logger";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { isTracingEnabled, createTracer, nullTracer, PID, inferPipelineKind } from "@/Lib/Pipeline/Tracer";
import { PaperFunnel } from "@/Lib/Pipeline/PaperFunnel";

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
  /** Pipeline tracer (real when TRACE=1, no-op otherwise) */
  readonly tracer: Tracer;
  /** Per-paper provenance funnel (Online search only). undefined when TRACE != "1". */
  readonly funnel?: PaperFunnel;

  /** @deprecated Use ctx.progress.stage() instead */
  updateStep(step: string, detail: string): void;
  checkAbort(): void;

  startTimer(name: string): void;
  stopTimer(name: string): number;
  /** End all active timer spans (for error cleanup). Safe to call even if no timers are running. */
  stopAllTimers(): void;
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
  const tracingOn = isTracingEnabled();
  const tracer = tracingOn ? createTracer(opts.queryId) : nullTracer;
  const funnel = tracingOn ? new PaperFunnel() : undefined;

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
    tracer,
    funnel,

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
      tracer.startSpan(name, { kind: inferPipelineKind(name), pid: PID.PIPELINE, tid: 1 });
    },

    stopTimer(name: string): number {
      const start = timerStarts[name];
      if (start == null) throw new Error(`Timer "${name}" was never started`);
      const elapsed = Date.now() - start;
      timings[name] = elapsed;
      delete timerStarts[name];
      tracer.endSpanByName(name, PID.PIPELINE, 1);
      return elapsed;
    },

    stopAllTimers() {
      for (const name of Object.keys(timerStarts)) {
        const start = timerStarts[name];
        if (start != null) {
          timings[name] = Date.now() - start;
          delete timerStarts[name];
          tracer.endSpanByName(name, PID.PIPELINE, 1);
        }
      }
    },

    getTimings() {
      return { ...timings };
    },
  };
}

type PipelineContextOpts = Parameters<typeof createPipelineContext>[0];

/**
 * Create a PipelineContext AND inject queryId/libraryId into AsyncLocalStorage.
 * All downstream `log.*()` calls within `fn` automatically include these fields.
 */
export function runInPipelineContext<T>(opts: PipelineContextOpts, fn: (ctx: PipelineContext) => T): T {
  const ctx = createPipelineContext(opts);
  return runWithLogContext({ queryId: opts.queryId, libraryId: opts.libraryId }, () => fn(ctx));
}
