import type { Semaphore } from "@/Lib/Concurrency/Semaphore";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { errorText } from "@/Lib/Errors/ErrorContext";

/** Context passed to every step execution */
export interface StepContext {
  paperId: string;
  /** The library ingested papers are tagged with. */
  libraryId: string;
  signal?: AbortSignal;
  onProgress?: (stepName: string, status: "waiting" | "processing" | "done" | "failed") => void;
  semaphores?: Record<string, Semaphore>;
  tracer?: Tracer;
  tracerPid?: number;
  tracerTid?: number;
}

/** Result returned by BaseStep.run() */
export interface StepResult<T> {
  output: T;
  status: "success" | "failed";
  /** What the error said when a step fell back, so the caller's record keeps it. */
  error?: string;
  durationMs: number;
}

/** Read afresh: a stop can land while the step awaits. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** Thrown when a step detects abort signal */
export class StepCancelledError extends Error {
  constructor(public stepName: string) {
    super(`Step "${stepName}" cancelled`);
    this.name = "AbortError";
  }
}

/**
 * Base class for pipeline steps.
 *
 * Provides unified: semaphore acquire/release, abort checking,
 * timing, progress emit, and fallback handling.
 *
 * Subclasses implement `execute()` and optionally `getSemaphore()` / `getFallback()`.
 */
export abstract class BaseStep<TInput, TOutput> {
  abstract name: string;

  /** Core logic — subclass implements this */
  protected abstract execute(input: TInput, ctx: StepContext): Promise<TOutput>;

  /** Return a semaphore to limit concurrency for this step, or null for unlimited */
  protected getSemaphore(ctx: StepContext): Semaphore | null {
    return ctx.semaphores?.[this.name] ?? null;
  }

  /** Return a fallback output on error, or undefined to propagate the error */
  protected getFallback(_input: TInput, _error: Error): TOutput | undefined {
    return undefined;
  }

  /**
   * Longest the step may work once it holds its slot; past it the step's signal aborts and the step
   * fails with a TimeoutError (its fallback applies). Undefined = no deadline of its own.
   */
  protected readonly deadlineMs: number | undefined = undefined;

  async run(input: TInput, ctx: StepContext): Promise<StepResult<TOutput>> {
    const sem = this.getSemaphore(ctx);
    const start = Date.now();
    let acquired = false;

    try {
      if (sem != null) {
        ctx.onProgress?.(this.name, "waiting");
        const waitStart = Date.now();
        const semWaitMs = await sem.acquire(ctx.signal);
        acquired = true;
        if (ctx.tracer != null && semWaitMs > 0) {
          ctx.tracer.addCompletedSpan(`sem_wait:${this.name}`, waitStart, semWaitMs, {
            kind: "tool",
            pid: ctx.tracerPid,
            tid: ctx.tracerTid,
            attrs: { semaphore_wait_ms: semWaitMs },
          });
        }
      }

      if (ctx.signal?.aborted === true) throw new StepCancelledError(this.name);

      const deadline = this.deadlineMs != null ? AbortSignal.timeout(this.deadlineMs) : null;
      const stepCtx =
        deadline == null
          ? ctx
          : { ...ctx, signal: ctx.signal != null ? AbortSignal.any([ctx.signal, deadline]) : deadline };
      ctx.onProgress?.(this.name, "processing");
      let output: TOutput;
      try {
        output = await this.execute(input, stepCtx);
      } catch (err) {
        if (deadline?.aborted === true && !isAborted(ctx.signal)) {
          const timeout = new Error(`${this.name} exceeded its ${this.deadlineMs} ms deadline`);
          timeout.name = "TimeoutError";
          throw timeout;
        }
        throw err;
      }
      ctx.onProgress?.(this.name, "done");

      return { output, status: "success", durationMs: Date.now() - start };
    } catch (err) {
      if (ctx.signal?.aborted === true) throw new StepCancelledError(this.name);

      const error = err instanceof Error ? err : new Error(String(err));
      const fallback = this.getFallback(input, error);
      if (fallback !== undefined) {
        const reason = errorText(error);
        log.warn({ module: this.name }, `Fallback: ${reason}`);
        ctx.onProgress?.(this.name, "failed");
        return { output: fallback, status: "failed", error: reason, durationMs: Date.now() - start };
      }
      throw err;
    } finally {
      if (sem != null && acquired) sem.release();
    }
  }
}
