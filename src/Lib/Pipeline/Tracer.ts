import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDataDir } from "@/Lib/Paths";
import { log } from "@/Lib/Logger";

const TRACES_DIR = join(resolveDataDir(), "traces");

// ─── Constants ────────────────────────────────────────────────

export const PID = {
  PIPELINE: 1,
  SEARCH: 2,
  ACQUISITION: 3,
  INGESTION: 4,
  DR_AGENTS: 5,
  CONNECTOR: 6,
} as const;

/** Reserved TID for background embed flusher / enrichment (not tied to a specific paper) */
export const TID_BACKGROUND = 99;

const PID_NAMES: Record<number, string> = {
  [PID.PIPELINE]: "Pipeline",
  [PID.SEARCH]: "Search",
  [PID.ACQUISITION]: "Acquisition",
  [PID.INGESTION]: "Ingestion",
  [PID.DR_AGENTS]: "Deep Research",
  [PID.CONNECTOR]: "Browser Connector",
};

// ─── Types ────────────────────────────────────────────────────

export type SpanKind = "chain" | "llm" | "retriever" | "reranker" | "embedding" | "tool";

export interface TraceSpan {
  id: string;
  parentId: string | null;
  name: string;
  kind: SpanKind;
  startMs: number;
  endMs: number | null;
  durationMs: number | null;
  status: "ok" | "error" | "degraded";
  attrs: Record<string, unknown>;
  pid: number;
  tid: number;
}

export interface SpanOpts {
  kind: SpanKind;
  parentId?: string;
  pid?: number;
  tid?: number;
  attrs?: Record<string, unknown>;
}

export interface SpanHandle {
  readonly id: string;
  setAttr(key: string, value: unknown): void;
  setStatus(status: "ok" | "error" | "degraded"): void;
  end(): void;
}

export interface TraceAnalysis {
  queryId: string;
  mode: "local" | "online" | "hybrid" | "unknown";
  totalDurationMs: number;
  generatedAt: string;
  stageBreakdown: Array<{ stage: string; durationMs: number; pct: number }>;
  slowestSpans: Array<{ name: string; pid: number; tid: number; durationMs: number; paper?: string }>;
  acquisitionSummary?: {
    totalPapers: number;
    successCount: number;
    byProvider: Array<{ provider: string; attempts: number; successes: number; avgMs: number }>;
  };
  ingestionSummary?: {
    totalPapers: number;
    byPhase: Array<{ phase: string; avgMs: number; totalMs: number }>;
  };
  searchSummary?: {
    providers: Array<{
      name: string;
      durationMs: number;
      resultCount: number;
      status: TraceSpan["status"];
      error?: string;
    }>;
  };
  connectorSummary?: {
    tasks: number;
    maxParallel: number;
    queueMs: { median: number; max: number };
    runMs: { median: number; max: number };
    outcomes: Record<string, number>;
    byHost: Array<{ host: string; tasks: number; ok: number; timeouts: number; failed: number }>;
  };
  concurrency?: {
    maxParallelAcquisitions: number;
    maxParallelIngestions: number;
  };
  bottleneckAnalysis: { primaryBottleneck: string; reason: string } | null;
}

export interface Tracer {
  startSpan(name: string, opts: SpanOpts): SpanHandle;
  endSpanByName(name: string, pid?: number, tid?: number): void;
  addCompletedSpan(name: string, wallStartMs: number, durationMs: number, opts: SpanOpts): SpanHandle;
  event(name: string, opts?: { attrs?: Record<string, unknown>; pid?: number; tid?: number }): void;
  allocateTid(pid: number, label?: string): number;
  nameTid(pid: number, tid: number, label: string): void;
  exportPerfetto(): { traceEvents: unknown[] };
  exportAnalysis(): TraceAnalysis;
  getSpans(): readonly TraceSpan[];
}

// ─── Null tracer (zero allocation, frozen) ────────────────────

const nullSpanHandle: SpanHandle = Object.freeze({
  id: "",
  setAttr() {},
  setStatus() {},
  end() {},
});

const NULL_PERFETTO: { traceEvents: unknown[] } = { traceEvents: [] };
const NULL_ANALYSIS: TraceAnalysis = {
  queryId: "",
  mode: "unknown",
  totalDurationMs: 0,
  generatedAt: "",
  stageBreakdown: [],
  slowestSpans: [],
  bottleneckAnalysis: null,
};

export const nullTracer: Tracer = Object.freeze({
  startSpan() {
    return nullSpanHandle;
  },
  endSpanByName() {},
  addCompletedSpan() {
    return nullSpanHandle;
  },
  event() {},
  allocateTid() {
    return 0;
  },
  nameTid() {},
  exportPerfetto() {
    return NULL_PERFETTO;
  },
  exportAnalysis() {
    return NULL_ANALYSIS;
  },
  getSpans() {
    return [];
  },
});

// ─── Real tracer ──────────────────────────────────────────────

export function createTracer(traceId: string): Tracer {
  const epochWall = Date.now();
  const spans: TraceSpan[] = [];
  const activeSpans = new Map<string, TraceSpan>();
  const tidCounters = new Map<number, number>();
  const tidLabels = new Map<string, string>();

  function rel(): number {
    return Date.now() - epochWall;
  }

  function makeSpan(name: string, startMs: number, opts: SpanOpts): TraceSpan {
    return {
      id: `sp-${randomBytes(6).toString("hex")}`,
      parentId: opts.parentId ?? null,
      name,
      kind: opts.kind,
      startMs,
      endMs: null,
      durationMs: null,
      status: "ok",
      attrs: { ...(opts.attrs ?? {}) },
      pid: opts.pid ?? PID.PIPELINE,
      tid: opts.tid ?? 1,
    };
  }

  function makeHandle(span: TraceSpan): SpanHandle {
    let ended = false;
    return {
      get id() {
        return span.id;
      },
      setAttr(k, v) {
        span.attrs[k] = v;
      },
      setStatus(s) {
        span.status = s;
      },
      end() {
        if (ended) return;
        ended = true;
        const now = rel();
        span.endMs = now;
        span.durationMs = now - span.startMs;
        const key = `${span.pid}:${span.tid}:${span.name}`;
        if (activeSpans.get(key) === span) activeSpans.delete(key);
      },
    };
  }

  return {
    startSpan(name, opts) {
      const span = makeSpan(name, rel(), opts);
      spans.push(span);
      activeSpans.set(`${span.pid}:${span.tid}:${span.name}`, span);
      return makeHandle(span);
    },

    endSpanByName(name, pid = PID.PIPELINE, tid = 1) {
      const key = `${pid}:${tid}:${name}`;
      const span = activeSpans.get(key);
      if (span == null) return;
      span.endMs = rel();
      span.durationMs = span.endMs - span.startMs;
      activeSpans.delete(key);
    },

    addCompletedSpan(name, wallStartMs, durationMs, opts) {
      const span = makeSpan(name, wallStartMs - epochWall, opts);
      span.endMs = span.startMs + durationMs;
      span.durationMs = durationMs;
      spans.push(span);
      return makeHandle(span);
    },

    event(name, opts) {
      const ts = rel();
      spans.push({
        id: `ev-${randomBytes(4).toString("hex")}`,
        parentId: null,
        name,
        kind: "tool",
        startMs: ts,
        endMs: ts,
        durationMs: 0,
        status: "ok",
        attrs: { ...(opts?.attrs ?? {}), _event: true },
        pid: opts?.pid ?? PID.PIPELINE,
        tid: opts?.tid ?? 1,
      });
    },

    allocateTid(pid, label) {
      const tid = (tidCounters.get(pid) ?? 0) + 1;
      tidCounters.set(pid, tid);
      if (label != null) tidLabels.set(`${pid}:${tid}`, label);
      return tid;
    },

    nameTid(pid, tid, label) {
      tidLabels.set(`${pid}:${tid}`, label);
    },

    exportPerfetto() {
      const events: unknown[] = [];
      const usedPids = new Set(spans.map((s) => s.pid));

      for (const [pidStr, name] of Object.entries(PID_NAMES)) {
        if (!usedPids.has(Number(pidStr))) continue;
        events.push({ ph: "M", pid: Number(pidStr), name: "process_name", args: { name } });
      }
      for (const [key, label] of tidLabels) {
        const [p, t] = key.split(":");
        events.push({ ph: "M", pid: Number(p), tid: Number(t), name: "thread_name", args: { name: label } });
      }

      for (const s of spans) {
        const attrs = filterInternal(s.attrs);
        if (s.attrs["_event"] === true) {
          events.push({
            ph: "i",
            pid: s.pid,
            tid: s.tid,
            name: s.name,
            cat: s.kind,
            ts: s.startMs * 1000,
            s: "t",
            args: attrs,
          });
        } else if (s.durationMs != null) {
          events.push({
            ph: "X",
            pid: s.pid,
            tid: s.tid,
            name: s.name,
            cat: s.kind,
            ts: s.startMs * 1000,
            dur: s.durationMs * 1000,
            args: { ...attrs, status: s.status },
          });
        } else {
          events.push({
            ph: "B",
            pid: s.pid,
            tid: s.tid,
            name: s.name,
            cat: s.kind,
            ts: s.startMs * 1000,
            args: { ...attrs, status: "incomplete" },
          });
        }
      }
      return { traceEvents: events };
    },

    exportAnalysis() {
      return buildAnalysis(traceId, rel(), spans, tidLabels);
    },

    getSpans: () => spans,
  };
}

// ─── Analysis builder ─────────────────────────────────────────

type CompletedSpan = TraceSpan & { durationMs: number };

function buildAnalysis(
  queryId: string,
  totalMs: number,
  spans: readonly TraceSpan[],
  tidLabels: ReadonlyMap<string, string>,
): TraceAnalysis {
  const real = spans.filter((s): s is CompletedSpan => s.attrs["_event"] !== true && s.durationMs != null);

  // Read pipeline mode from explicit event (set by QueryExecutor), fall back to span inference
  const modeEvent = spans.find((s) => s.name === "pipeline_mode" && s.attrs["_event"] === true);
  const explicitMode = modeEvent?.attrs["searchMode"] as string | undefined;
  let mode: TraceAnalysis["mode"] = "unknown";
  if (explicitMode === "local" || explicitMode === "online" || explicitMode === "hybrid") {
    mode = explicitMode;
  } else {
    const spanNames = new Set(real.map((s) => s.name));
    const hasOnline = spanNames.has("online_search");
    const hasLocal = spanNames.has("retrieval");
    mode = hasOnline && hasLocal ? "hybrid" : hasOnline ? "online" : hasLocal ? "local" : "unknown";
  }

  // Exclude sub-spans that are children of other PID.PIPELINE spans to avoid
  // double-counting in the breakdown (e.g. ann_embed/ann_lance inside early_ann,
  // rerank_api inside reranking). Only top-level pipeline stages are included.
  const SUB_SPANS = new Set(["ann_embed", "ann_lance", "rerank_api"]);
  const pipelineSpans = real.filter((s) => s.pid === PID.PIPELINE && !SUB_SPANS.has(s.name));
  const stageBreakdown = computeStageBreakdown(pipelineSpans, totalMs);

  const sorted = [...real].sort((a, b) => b.durationMs - a.durationMs);
  const slowestSpans = sorted.slice(0, 10).map((s) => ({
    name: s.name,
    pid: s.pid,
    tid: s.tid,
    durationMs: s.durationMs,
    paper: tidLabels.get(`${s.pid}:${s.tid}`),
  }));

  const acqSpans = real.filter((s) => s.pid === PID.ACQUISITION && !s.name.startsWith("sem_wait:"));
  const provMap = new Map<string, { attempts: number; successes: number; totalMs: number }>();
  for (const s of acqSpans) {
    const e = provMap.get(s.name) ?? { attempts: 0, successes: 0, totalMs: 0 };
    e.attempts++;
    if (s.status !== "error") e.successes++;
    e.totalMs += s.durationMs;
    provMap.set(s.name, e);
  }
  const acqTids = new Set(acqSpans.map((s) => s.tid));
  const OUTCOME_SPANS = new Set(["download", "fulltext"]);
  const successTids = new Set(
    acqSpans.filter((s) => OUTCOME_SPANS.has(s.name) && s.attrs["success"] === true).map((s) => s.tid),
  );

  const ingSpans = real.filter((s) => s.pid === PID.INGESTION);
  const phaseMap = new Map<string, { totalMs: number; count: number }>();
  for (const s of ingSpans) {
    const e = phaseMap.get(s.name) ?? { totalMs: 0, count: 0 };
    e.totalMs += s.durationMs;
    e.count++;
    phaseMap.set(s.name, e);
  }

  const bottleneck =
    stageBreakdown.length > 0 ? stageBreakdown.reduce((a, b) => (a.durationMs > b.durationMs ? a : b)) : null;

  const analysis: TraceAnalysis = {
    queryId,
    mode,
    totalDurationMs: totalMs,
    generatedAt: new Date().toISOString(),
    stageBreakdown,
    slowestSpans,
    bottleneckAnalysis:
      bottleneck != null
        ? {
            primaryBottleneck: bottleneck.stage,
            reason: `"${bottleneck.stage}" accounts for ${bottleneck.pct}% of total time (${bottleneck.durationMs}ms / ${totalMs}ms).`,
          }
        : null,
  };

  // Only include online-specific sections when relevant data exists
  if (acqTids.size > 0) {
    analysis.acquisitionSummary = {
      totalPapers: acqTids.size,
      successCount: successTids.size,
      byProvider: [...provMap].map(([provider, e]) => ({
        provider,
        attempts: e.attempts,
        successes: e.successes,
        avgMs: e.attempts > 0 ? Math.round(e.totalMs / e.attempts) : 0,
      })),
    };
  }

  if (ingSpans.length > 0) {
    analysis.ingestionSummary = {
      totalPapers: new Set(ingSpans.map((s) => s.tid)).size,
      byPhase: [...phaseMap].map(([phase, e]) => ({
        phase,
        totalMs: e.totalMs,
        avgMs: e.count > 0 ? Math.round(e.totalMs / e.count) : 0,
      })),
    };
  }

  const searchSpans = real.filter((s) => s.pid === PID.SEARCH && s.name.startsWith("search:"));
  if (searchSpans.length > 0) {
    analysis.searchSummary = {
      providers: searchSpans.map((s) => ({
        name: s.name.replace("search:", ""),
        durationMs: s.durationMs,
        resultCount: (s.attrs["resultCount"] as number) ?? 0,
        status: s.status,
        ...(typeof s.attrs["error"] === "string" ? { error: s.attrs["error"] } : {}),
      })),
    };
  }

  const connectorDone = spans.filter((s) => s.pid === PID.CONNECTOR && s.name === "connector:done");
  if (connectorDone.length > 0) {
    analysis.connectorSummary = summarizeConnector(
      connectorDone,
      real.filter((s) => s.pid === PID.CONNECTOR && s.name === "connector:running"),
    );
  }

  if (acqTids.size > 0 || ingSpans.length > 0) {
    analysis.concurrency = {
      maxParallelAcquisitions: computeMaxParallel(real.filter((s) => s.pid === PID.ACQUISITION)),
      maxParallelIngestions: computeMaxParallel(real.filter((s) => s.pid === PID.INGESTION)),
    };
  }

  return analysis;
}

function attrNumber(attrs: Record<string, unknown>, key: string): number {
  const value = attrs[key];
  return typeof value === "number" ? value : 0;
}

function attrString(attrs: Record<string, unknown>, key: string, fallback: string): string {
  const value = attrs[key];
  return typeof value === "string" ? value : fallback;
}

function medianAndMax(values: number[]): { median: number; max: number } {
  if (values.length === 0) return { median: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return { median: sorted[Math.floor(sorted.length / 2)] ?? 0, max: sorted[sorted.length - 1] ?? 0 };
}

/** One "connector:done" event per browser task: how long it queued and ran, how it ended, on which host. */
function summarizeConnector(
  done: readonly TraceSpan[],
  running: readonly CompletedSpan[],
): NonNullable<TraceAnalysis["connectorSummary"]> {
  const outcomes: Record<string, number> = {};
  const hosts = new Map<string, { tasks: number; ok: number; timeouts: number; failed: number }>();
  for (const event of done) {
    const outcome = attrString(event.attrs, "outcome", "failed");
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    const host = attrString(event.attrs, "host", "unknown");
    const entry = hosts.get(host) ?? { tasks: 0, ok: 0, timeouts: 0, failed: 0 };
    entry.tasks++;
    if (outcome.startsWith("ok")) entry.ok++;
    else if (outcome.startsWith("timeout")) entry.timeouts++;
    else entry.failed++;
    hosts.set(host, entry);
  }
  return {
    tasks: done.length,
    maxParallel: computeMaxParallel(running),
    queueMs: medianAndMax(done.map((event) => attrNumber(event.attrs, "queueMs"))),
    runMs: medianAndMax(done.map((event) => attrNumber(event.attrs, "runMs"))),
    outcomes,
    byHost: [...hosts].map(([host, entry]) => ({ host, ...entry })).sort((a, b) => b.tasks - a.tasks),
  };
}

/**
 * Each pipeline span's duration and its share of the run's total time (duration / totalMs), in start
 * order: the share the bottleneck reason quotes beside the same two numbers. Parallel spans overlap,
 * so the shares can add up to more than 100%.
 */
function computeStageBreakdown(
  spans: readonly CompletedSpan[],
  totalMs: number,
): Array<{ stage: string; durationMs: number; pct: number }> {
  if (totalMs <= 0) return [];
  return [...spans]
    .sort((a, b) => a.startMs - b.startMs)
    .map((s) => ({ stage: s.name, durationMs: s.durationMs, pct: Math.round((s.durationMs / totalMs) * 1000) / 10 }));
}

function computeMaxParallel(spans: readonly CompletedSpan[]): number {
  if (spans.length === 0) return 0;
  const events: Array<{ ms: number; delta: number }> = [];
  for (const s of spans) {
    events.push({ ms: s.startMs, delta: 1 });
    events.push({ ms: s.startMs + s.durationMs, delta: -1 });
  }
  events.sort((a, b) => a.ms - b.ms || a.delta - b.delta);
  let max = 0;
  let cur = 0;
  for (const e of events) {
    cur += e.delta;
    if (cur > max) max = cur;
  }
  return max;
}

function filterInternal(attrs: Record<string, unknown>): Record<string, unknown> {
  const { _event: _, ...rest } = attrs;
  return rest;
}

// ─── Helpers ──────────────────────────────────────────────────

/** Trace files on disk (`TRACE=1`, `serve --trace`). */
export function isTracingEnabled(): boolean {
  return process.env["TRACE"] === "1";
}

/**
 * Whether a run records spans: for trace files, or for telemetry, which sends each run's trace in its run
 * file (Lib/Telemetry/RunUpload.ts) without writing it to disk. Set by the telemetry lifecycle.
 */
let tracingForTelemetry = false;

export function setTracingForTelemetry(on: boolean): void {
  tracingForTelemetry = on;
}

export function isTracingRecorded(): boolean {
  return isTracingEnabled() || tracingForTelemetry;
}

interface TraceSnapshot {
  analysis: TraceAnalysis;
  perfetto: { traceEvents: unknown[] };
}

/** Frozen trace snapshots kept in memory by run ID so delayed feedback uploads preserve exact run durations. */
const recentTraces = new Map<string, TraceSnapshot>();
const MAX_RECENT_TRACES = 20;

/** Freeze a finished run's trace for telemetry/feedback (and write trace files when `TRACE=1`). */
export function finishTrace(queryId: string, tracer: Tracer): void {
  let snapshot: TraceSnapshot | undefined;
  if (tracingForTelemetry && tracer.getSpans().length > 0) {
    snapshot = { analysis: tracer.exportAnalysis(), perfetto: tracer.exportPerfetto() };
    recentTraces.set(queryId, snapshot);
    while (recentTraces.size > MAX_RECENT_TRACES) {
      const oldest = recentTraces.keys().next().value;
      if (oldest == null) break;
      recentTraces.delete(oldest);
    }
  }
  if (isTracingEnabled()) writeTraceFiles(queryId, tracer, snapshot);
}

/** A finished run's trace, once: its analysis and Perfetto events. */
export function takeTrace(queryId: string): TraceSnapshot | null {
  const snapshot = recentTraces.get(queryId);
  if (snapshot == null) return null;
  recentTraces.delete(queryId);
  return snapshot;
}

/** Read a finished run's frozen in-memory trace without deleting it (used when attaching trace to opt-in feedback). */
export function peekTrace(queryId: string): TraceSnapshot | null {
  return recentTraces.get(queryId) ?? null;
}

export function inferPipelineKind(name: string): SpanKind {
  if (name === "planning" || name === "answering" || name === "explaining") return "llm";
  if (name === "reranking") return "reranker";
  if (name.includes("retrieval") || name.includes("fts") || name.includes("ann")) return "retriever";
  return "chain";
}

export function writeTraceFiles(queryId: string, tracer: Tracer, snapshot?: TraceSnapshot): void {
  if (tracer.getSpans().length === 0) return;
  try {
    mkdirSync(TRACES_DIR, { recursive: true });
    const resolved = snapshot ?? { analysis: tracer.exportAnalysis(), perfetto: tracer.exportPerfetto() };
    const perfetto = JSON.stringify(resolved.perfetto, null, 2);
    const analysis = JSON.stringify(resolved.analysis, null, 2);
    writeFileSync(join(TRACES_DIR, `${queryId}.trace.json`), perfetto);
    writeFileSync(join(TRACES_DIR, `${queryId}.trace-analysis.json`), analysis);
    log.info({ module: "Tracer" }, `Trace files written: ${TRACES_DIR}/${queryId}.trace*.json`);
  } catch (err) {
    log.warn({ module: "Tracer" }, `Failed to write trace files: ${(err as Error).message}`);
  }
}
