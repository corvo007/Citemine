import { z } from "zod";
import type { Tracer } from "@/Lib/Pipeline/Tracer";

/**
 * Wall-clock timings of the stages of a job that runs where the run's tracer cannot (another
 * thread), replayed into the trace afterwards as completed spans. Recording is always on: it costs
 * two clock reads a stage, and the thread's reply carries the entries back.
 */
export const stageTimingSchema = z.object({
  name: z.string(),
  /** Wall-clock start (Date.now()), which the tracer maps onto its own epoch. */
  startMs: z.number(),
  durationMs: z.number(),
  attrs: z.record(z.string(), z.number()).optional(),
});
export type StageTiming = z.infer<typeof stageTimingSchema>;

export interface StageRecorder {
  readonly entries: StageTiming[];
  /** Start a stage; the returned function ends it, with the numbers known only by then. */
  begin(name: string): (attrs?: Record<string, number>) => void;
  time<T>(name: string, fn: () => T, attrs?: Record<string, number>): T;
  timeAsync<T>(name: string, fn: () => Promise<T>, attrs?: Record<string, number>): Promise<T>;
}

export function createStageRecorder(): StageRecorder {
  const entries: StageTiming[] = [];
  const begin = (name: string) => {
    const startMs = Date.now();
    const started = performance.now();
    return (attrs?: Record<string, number>): void => {
      entries.push({ name, startMs, durationMs: performance.now() - started, ...(attrs != null ? { attrs } : {}) });
    };
  };
  return {
    entries,
    begin,
    time(name, fn, attrs) {
      const end = begin(name);
      try {
        return fn();
      } finally {
        end(attrs);
      }
    },
    async timeAsync(name, fn, attrs) {
      const end = begin(name);
      try {
        return await fn();
      } finally {
        end(attrs);
      }
    },
  };
}

/** Where replayed stage spans go in a trace: the run's tracer and the paper's row, under the provider's span. */
export interface StageSpanTarget {
  tracer: Tracer;
  pid?: number;
  tid?: number;
  parentId?: string;
}

export function addStageSpans(timings: readonly StageTiming[], target: StageSpanTarget): void {
  const { tracer, ...opts } = target;
  for (const timing of timings) {
    tracer.addCompletedSpan(timing.name, timing.startMs, timing.durationMs, {
      kind: "tool",
      ...opts,
      ...(timing.attrs != null ? { attrs: timing.attrs } : {}),
    });
  }
}
