/**
 * Main-thread side of local PDF extraction. The docext addon's page calls are synchronous and its
 * first use compiles the layout model (~14 s on CoreML), so all of it runs on one worker thread
 * (LocalExtractorWorker.ts) and this module only posts jobs and receives regions. The main thread
 * never loads the addon: its models and MuPDF context are one per process, and a second thread's
 * init would rebuild the layout session under the first.
 *
 * The thread starts with the first job (or a warm-up sent when a run that may parse PDFs begins) and
 * stays up, keeping the models warm; it does not hold the process open while idle. Its log lines are
 * written by the main logger in the caller's context.
 */

import { Worker } from "node:worker_threads";
import { AsyncResource } from "node:async_hooks";
import { getAsset } from "node:sea";
import { join } from "node:path";
import { z } from "zod";
import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrAdapter } from "@/Providers/OCR/Types";
import type { LocalDoclingConfig } from "@/Providers/OCR/LocalExtractor";
import {
  extractorResponseSchema,
  workerLogRecordSchema,
  type ExtractorRequest,
  type ExtractorResponse,
} from "@/Providers/OCR/LocalExtractorProtocol";
import { log } from "@/Lib/Logger";
import { TimeoutError } from "@/Lib/Errors/ApiError";
import { waitUntil } from "@/Lib/Concurrency/Retry";
import { repairCorruptedModelGroup } from "@/Lib/LocalModels/Download";
import { addStageSpans } from "@/Lib/Pipeline/StageTimings";
import { disableOnnxRuntimeTelemetry } from "@/Lib/Native/OnnxRuntime";
import { setNativeOpTag } from "@/Lib/Native/CrashReporting";
import { pathCoarseFeatures } from "@/Lib/Telemetry/Sanitize";
import { captureError, errorKind, track } from "@/Lib/Telemetry/Telemetry";
import { reportLocalExtractionSystem } from "@/Lib/Telemetry/SystemInfo";
import { extractionModelsReady, localModelsInstalled, startLocalModelDownload } from "@/Lib/LocalModels/Download";

/** The SEA embeds the thread's bundle under this asset name (scripts/build-sea.mjs). */
const SEA_WORKER_ASSET = "local-extractor-worker.cjs";
/** The packaged bundle's file beside citemine.js (scripts/build.mjs). */
const BUNDLED_WORKER_FILE = "local-extractor-worker.js";

const levelSchema = z.enum(["trace", "debug", "info", "warn", "error", "fatal"]);
const LEVEL_BY_NUMBER: Record<number, string> = {
  10: "trace",
  20: "debug",
  30: "info",
  40: "warn",
  50: "error",
  60: "fatal",
};

type JobResponse = Exclude<ExtractorResponse, { kind: "log" } | { kind: "system" }>;
type JobRequest = Exclude<ExtractorRequest, { kind: "stop" }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface PendingJob {
  worker: Worker;
  settle: (response: JobResponse) => void;
  fail: (error: Error) => void;
  /** Writes a log line in the context (request, query) of the call that started the job. */
  logInCallerContext: (write: () => void) => void;
}

/** Kill a stalled extraction worker if no native_op heartbeat advances within this budget. */
const EXTRACTION_STALL_MS = 120_000;
const WARMUP_STALL_MS = 180_000;

let thread: Worker | null = null;
/** The thread a warm-up was sent to: one per thread, and a thread started afresh gets its own. */
let warmedThread: Worker | null = null;
const pending = new Map<number, PendingJob>();
let nextJobId = 1;
const lastNativeOpByWorker = new WeakMap<Worker, string>();
let watchdogTimer: NodeJS.Timeout | null = null;
const intentionalStops = new WeakSet<Worker>();
const reportedThreadErrors = new WeakSet<Worker>();

function getNativeOp(worker: Worker | null): string {
  return worker != null ? (lastNativeOpByWorker.get(worker) ?? "idle") : "idle";
}

function hasPendingJobs(worker: Worker): boolean {
  for (const job of pending.values()) {
    if (job.worker === worker) return true;
  }
  return false;
}

function pendingCountFor(worker: Worker): number {
  let count = 0;
  for (const job of pending.values()) {
    if (job.worker === worker) count++;
  }
  return count;
}

function pendingIdsFor(worker: Worker): number[] {
  const ids: number[] = [];
  for (const [id, job] of pending.entries()) {
    if (job.worker === worker) ids.push(id);
  }
  return ids;
}

function clearWatchdog(): void {
  if (watchdogTimer != null) {
    clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }
}

function armWatchdog(worker: Worker, timeoutMs: number): void {
  if (thread !== worker) return;
  clearWatchdog();
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null;
    if (thread !== worker || intentionalStops.has(worker) || !hasPendingJobs(worker)) return;
    const nativeOp = getNativeOp(worker);
    const err = new TimeoutError(
      `Local extraction worker stalled during ${nativeOp} for ${timeoutMs}ms`,
      "local_docling",
    );
    log.error({ module: "LocalExtractor", lastNativeOp: nativeOp, timeoutMs }, err.message);
    reportExtractorThreadFailure(worker, "watchdog_timeout", err);
    failAll(worker, err);
    void worker.terminate();
  }, timeoutMs);
  watchdogTimer.unref();
}

function reportExtractorThreadFailure(worker: Worker, kind: string, err: Error, exitCode?: number): void {
  if (intentionalStops.has(worker) || reportedThreadErrors.has(worker)) return;
  reportedThreadErrors.add(worker);
  const nativeOp = getNativeOp(worker);
  captureError(err, {
    area: "native:local_extractor_thread",
    tags: {
      native_thread: "local_extractor",
      last_native_op: nativeOp,
      ...(exitCode != null && { exit_code: String(exitCode) }),
    },
    contexts: { native: { pendingJobs: pendingCountFor(worker), lastNativeOp: nativeOp, kind } },
  });
  track("native_worker_error", {
    worker: "local_extractor",
    kind,
    error_kind: errorKind(err),
    exit_code: exitCode ?? null,
    last_native_op: nativeOp,
  });
}

export const adapter: OcrAdapter<"local_docling"> = {
  parse(config, pdfPath, options) {
    return extractPdfLocally(pdfPath, {
      confidenceThreshold: config.confidenceThreshold,
      enableTableRecognition: config.enableTableRecognition,
      skipImages: options?.skipImages,
      signal: options?.signal,
      trace: options?.trace,
    });
  },
  prewarm: prewarmLocalExtractor,
};

/**
 * Start the thread and load the models in the background, so the first PDF does not wait for them
 * (about 12 s on CoreML). Called when a run that may parse PDFs starts; a thread that already loaded
 * them answers at once.
 */
export function prewarmLocalExtractor(): void {
  if (thread != null && warmedThread === thread) return;
  // Not downloaded yet: fetch them now; the first PDF waits for the files and loads them then.
  if (!localModelsInstalled("extraction")) {
    startLocalModelDownload();
    return;
  }
  const started = performance.now();
  const warmPromise = runJob({ kind: "warm" });
  const warmWorker = thread;
  warmPromise.then(
    () =>
      log.info(
        { module: "LocalExtractor", ms: Math.round(performance.now() - started) },
        "Local extraction models ready ahead of the first PDF",
      ),
    (error: unknown) => {
      if (warmWorker != null && intentionalStops.has(warmWorker)) return;
      log.warn(
        { module: "LocalExtractor", err: error },
        "Loading local extraction models ahead failed; the first PDF loads them",
      );
      if (warmedThread === warmWorker) warmedThread = null;
      const nativeOp = getNativeOp(warmWorker);
      captureError(error, {
        area: "native:local_extractor_warmup",
        tags: { native_thread: "local_extractor", last_native_op: nativeOp },
      });
      track("native_worker_error", {
        worker: "local_extractor",
        kind: "warmup_failed",
        error_kind: errorKind(error),
        last_native_op: nativeOp,
      });
    },
  );
  warmedThread = warmWorker;
}

/**
 * Layout-aware regions of a PDF (LocalExtractor.extractWithLocalDocling), on the extraction thread.
 * The thread's stage timings become spans of the run's trace when the caller passes one.
 */
export async function extractPdfLocally(pdfPath: string, config: LocalDoclingConfig): Promise<ContentRegion[]> {
  const { signal, trace, ...options } = config;
  await waitForModels(signal);
  const response = await runJob({ kind: "extract", pdfPath, options }, signal);
  if (response.kind !== "regions") throw new Error(`Local extraction answered ${response.kind} to a PDF extraction`);
  if (trace != null) addStageSpans(response.timings, trace);
  return response.regions;
}

/** The first pages' raw text layer, running heads included (LeadingText.extractLeadingText). */
export async function readLeadingText(pdfPath: string, pageCount = 2): Promise<string> {
  await waitForModels();
  const response = await runJob({ kind: "leading_text", pdfPath, pageCount });
  if (response.kind !== "text") throw new Error(`Local extraction answered ${response.kind} to a text read`);
  return response.text;
}

/** A first PDF that arrives while the models are still downloading waits for them, logged once per wait. */
async function waitForModels(signal?: AbortSignal): Promise<void> {
  if (localModelsInstalled("extraction")) return;
  log.info({ module: "LocalExtractor" }, "Waiting for the local PDF extraction models to finish downloading");
  await extractionModelsReady(signal);
}

/** Stop the extraction thread at shutdown; signal active jobs briefly before terminating the worker. */
export async function stopLocalExtractor(): Promise<void> {
  clearWatchdog();
  const running = thread;
  thread = null;
  if (warmedThread === running) warmedThread = null;
  setNativeOpTag("idle");
  if (running != null) {
    intentionalStops.add(running);
    const runningIds = pendingIdsFor(running);
    if (runningIds.length > 0) {
      for (const id of runningIds) running.postMessage({ kind: "stop", id } satisfies ExtractorRequest);
      await waitUntil(() => !hasPendingJobs(running), 300);
    }
    await running.terminate();
  }
}

function runJob(job: DistributiveOmit<JobRequest, "id">, signal?: AbortSignal): Promise<JobResponse> {
  const worker = (thread ??= startThread());
  const id = nextJobId++;
  const startOp = `ocr:${job.kind}`;
  lastNativeOpByWorker.set(worker, startOp);
  const pathExtra =
    job.kind === "extract" || job.kind === "leading_text"
      ? (() => {
          const features = pathCoarseFeatures(job.pdfPath);
          return {
            native_path_non_ascii: String(features.hasNonAscii),
            native_path_over_260: String(features.over260),
          };
        })()
      : undefined;
  setNativeOpTag(startOp, pathExtra);
  return new Promise<JobResponse>((resolve, reject) => {
    const onStop = (): void => worker.postMessage({ kind: "stop", id } satisfies ExtractorRequest);
    const done = (): void => {
      signal?.removeEventListener("abort", onStop);
      pending.delete(id);
      if (!hasPendingJobs(worker)) {
        worker.unref();
        if (thread === worker) {
          clearWatchdog();
          lastNativeOpByWorker.set(worker, "idle");
          setNativeOpTag("idle");
        }
      }
    };
    pending.set(id, {
      worker,
      settle: (response) => {
        done();
        if (response.kind !== "error") return resolve(response);
        if (/ORT init failed|Protobuf parsing failed|Load model from/i.test(response.message)) {
          void repairCorruptedModelGroup("extraction").catch((repairErr: unknown) =>
            log.debug({ module: "LocalExtractor", err: repairErr }, "Model repair check failed"),
          );
        }
        const error = new Error(response.message);
        error.name = response.name;
        if (response.stack != null) error.stack = response.stack;
        reject(error);
      },
      fail: (error) => {
        done();
        reject(error);
      },
      logInCallerContext: AsyncResource.bind((write: () => void) => write()),
    });
    // A job in flight keeps the process alive, as the same work on the main thread did.
    worker.ref();
    armWatchdog(worker, job.kind === "warm" ? WARMUP_STALL_MS : EXTRACTION_STALL_MS);
    worker.postMessage({ ...job, id } satisfies ExtractorRequest);
    // The thread checks for a stop between pages, as the main-thread extraction did.
    if (signal?.aborted === true) onStop();
    else signal?.addEventListener("abort", onStop, { once: true });
  });
}

function startThread(): Worker {
  disableOnnxRuntimeTelemetry();
  const worker = createWorker();
  worker.unref();
  // A message the protocol does not describe is a broken thread: fail its jobs, start afresh.
  const broken = (error: unknown): void => {
    const wrapped = error instanceof Error ? error : new Error(String(error));
    log.error({ module: "LocalExtractor", err: wrapped }, "Local extraction thread sent an unreadable message");
    reportExtractorThreadFailure(worker, "unreadable_message", wrapped);
    failAll(worker, wrapped);
    void worker.terminate();
  };
  worker.on("message", (value: unknown) => {
    try {
      const message = extractorResponseSchema.parse(value);
      if (message.kind === "log") {
        writeThreadLog(message.line);
      } else if (message.kind === "system") {
        if (thread === worker) reportLocalExtractionSystem(message.info);
      } else if (message.kind === "native_op") {
        if (thread !== worker) return;
        lastNativeOpByWorker.set(worker, message.op);
        if (hasPendingJobs(worker)) {
          armWatchdog(worker, message.op === "ocr:init" ? WARMUP_STALL_MS : EXTRACTION_STALL_MS);
        }
        setNativeOpTag(message.op, {
          ...(message.page != null && { native_page: String(message.page) }),
          ...(message.totalPages != null && { native_total_pages: String(message.totalPages) }),
        });
      } else {
        const job = pending.get(message.id);
        if (job != null && job.worker === worker) job.settle(message);
      }
    } catch (error) {
      broken(error);
    }
  });
  worker.on("messageerror", broken);
  worker.on("error", (error) => {
    reportExtractorThreadFailure(worker, "worker_error", error);
    failAll(worker, error);
  });
  worker.on("exit", (code) => {
    const err = new Error(`Local PDF extraction thread exited (code ${code})`);
    if (code !== 0) reportExtractorThreadFailure(worker, "worker_exit", err, code);
    failAll(worker, err);
  });
  return worker;
}

/** Jobs of a thread that failed or exited fail with it; the next job starts a new thread. */
function failAll(worker: Worker, error: Error): void {
  if (thread === worker) {
    thread = null;
    clearWatchdog();
    setNativeOpTag("idle");
  }
  if (warmedThread === worker) {
    warmedThread = null;
  }
  for (const job of [...pending.values()]) {
    if (job.worker === worker) job.fail(error);
  }
}

function createWorker(): Worker {
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
    return new Worker(getAsset(SEA_WORKER_ASSET, "utf8"), { eval: true });
  }
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    return new Worker(join(import.meta.dirname, BUNDLED_WORKER_FILE));
  }
  // Under tsx, the loader is registered on the main thread only: register it again on the new
  // thread before it imports the TypeScript entry.
  const tsx = JSON.stringify(import.meta.resolve("tsx/esm/api"));
  const entry = JSON.stringify(new URL("./LocalExtractorWorker.ts", import.meta.url).href);
  return new Worker(`import(${tsx}).then((tsx) => { tsx.register(); return import(${entry}); })`, { eval: true });
}

function writeThreadLog(line: string): void {
  const record = workerLogRecordSchema.parse(JSON.parse(line));
  const { level, msg, time: _time, pid: _pid, hostname: _hostname, extractionJob, ...fields } = record;
  const write = (): void => log[levelSchema.parse(LEVEL_BY_NUMBER[level])](fields, msg ?? "");
  const job = extractionJob != null ? pending.get(extractionJob) : undefined;
  if (job != null) job.logInCallerContext(write);
  else write();
}
