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
import { addStageSpans } from "@/Lib/Pipeline/StageTimings";
import { disableOnnxRuntimeTelemetry } from "@/Lib/Native/OnnxRuntime";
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
  settle: (response: JobResponse) => void;
  fail: (error: Error) => void;
  /** Writes a log line in the context (request, query) of the call that started the job. */
  logInCallerContext: (write: () => void) => void;
}

let thread: Worker | null = null;
/** The thread a warm-up was sent to: one per thread, and a thread started afresh gets its own. */
let warmedThread: Worker | null = null;
const pending = new Map<number, PendingJob>();
let nextJobId = 1;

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
  runJob({ kind: "warm" }).then(
    () =>
      log.info(
        { module: "LocalExtractor", ms: Math.round(performance.now() - started) },
        "Local extraction models ready ahead of the first PDF",
      ),
    (error: unknown) =>
      log.warn(
        { module: "LocalExtractor", err: error },
        "Loading local extraction models ahead failed; the first PDF loads them",
      ),
  );
  warmedThread = thread;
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

/** Stop the extraction thread at shutdown; its exit releases the native models. */
export async function stopLocalExtractor(): Promise<void> {
  const running = thread;
  thread = null;
  if (running != null) await running.terminate();
}

function runJob(job: DistributiveOmit<JobRequest, "id">, signal?: AbortSignal): Promise<JobResponse> {
  const worker = (thread ??= startThread());
  const id = nextJobId++;
  return new Promise<JobResponse>((resolve, reject) => {
    const onStop = (): void => worker.postMessage({ kind: "stop", id } satisfies ExtractorRequest);
    const done = (): void => {
      signal?.removeEventListener("abort", onStop);
      pending.delete(id);
      if (pending.size === 0) worker.unref();
    };
    pending.set(id, {
      settle: (response) => {
        done();
        if (response.kind !== "error") return resolve(response);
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
    log.error({ module: "LocalExtractor", err: error }, "Local extraction thread sent an unreadable message");
    failAll(worker, error instanceof Error ? error : new Error(String(error)));
    void worker.terminate();
  };
  worker.on("message", (value: unknown) => {
    try {
      const message = extractorResponseSchema.parse(value);
      if (message.kind === "log") writeThreadLog(message.line);
      else if (message.kind === "system") reportLocalExtractionSystem(message.info);
      else pending.get(message.id)?.settle(message);
    } catch (error) {
      broken(error);
    }
  });
  worker.on("messageerror", broken);
  worker.on("error", (error) => failAll(worker, error));
  worker.on("exit", (code) => failAll(worker, new Error(`Local PDF extraction thread exited (code ${code})`)));
  return worker;
}

/** Jobs of a thread that failed or exited fail with it; the next job starts a new thread. */
function failAll(worker: Worker, error: Error): void {
  if (thread === worker) thread = null;
  for (const job of [...pending.values()]) job.fail(error);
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
