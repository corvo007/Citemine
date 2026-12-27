/**
 * Main-thread side of sentence labelling: starts the labelling thread (DiscourseWorker.ts) with the installed
 * model at the first batch, posts batches and receives labels. The thread stays up between papers and does
 * not hold the process open while idle.
 */

import { Worker } from "node:worker_threads";
import { getAsset } from "node:sea";
import { join } from "node:path";
import {
  discourseResponseSchema,
  type DiscourseRequest,
  type DiscourseRow,
} from "@/Providers/Discourse/DiscourseProtocol";
import { invalidateDiscourseModelCache, type DiscourseModel } from "@/Providers/Discourse/DiscourseModel";
import { log } from "@/Lib/Logger";
import { waitUntil } from "@/Lib/Concurrency/Retry";
import { repairCorruptedModelGroup } from "@/Lib/LocalModels/Download";
import { disableOnnxRuntimeTelemetry } from "@/Lib/Native/OnnxRuntime";
import { setNativeOpTag } from "@/Lib/Native/CrashReporting";
import { captureError, errorKind, track } from "@/Lib/Telemetry/Telemetry";

/** The SEA embeds the thread's bundle under this asset name (scripts/build-sea.mjs). */
const SEA_WORKER_ASSET = "discourse-worker.cjs";
/** The packaged bundle's file beside citemine.js (scripts/build.mjs). */
const BUNDLED_WORKER_FILE = "discourse-worker.js";

/** The model could not be loaded or the thread died: nothing can be labelled until that is fixed. */
export class DiscourseUnavailableError extends Error {
  override name = "DiscourseUnavailableError";
}

export interface DiscourseLabels {
  labelIds: number[];
  confidences: number[];
}

interface PendingBatch {
  resolve: (labels: DiscourseLabels) => void;
  reject: (error: Error) => void;
}

interface Running {
  worker: Worker;
  /** Settles when the thread has loaded the model, or could not. */
  loaded: Promise<void>;
  failLoad: (error: Error) => void;
}

const DISCOURSE_BATCH_STALL_MS = 60_000;
const DISCOURSE_LOAD_STALL_MS = 120_000;

let running: Running | null = null;
const pending = new Map<number, PendingBatch>();
let nextBatchId = 1;
let watchdogTimer: NodeJS.Timeout | null = null;
const intentionalStops = new WeakSet<Worker>();
const reportedWorkerErrors = new WeakSet<Worker>();

function clearWatchdog(): void {
  if (watchdogTimer != null) {
    clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }
}

function armWatchdog(targetThread: Running, modelVersion: string, timeoutMs: number): void {
  clearWatchdog();
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null;
    if (running !== targetThread || intentionalStops.has(targetThread.worker)) return;
    const err = new DiscourseUnavailableError(`The discourse worker stalled during native inference (${timeoutMs}ms)`);
    log.error({ module: "Discourse", timeoutMs, modelVersion }, err.message);
    reportDiscourseWorkerFailure(targetThread.worker, "watchdog_timeout", err, modelVersion);
    fail(targetThread, err);
    void targetThread.worker.terminate();
  }, timeoutMs);
  watchdogTimer.unref();
}

function reportDiscourseWorkerFailure(
  worker: Worker,
  kind: string,
  err: Error,
  modelVersion: string,
  exitCode?: number,
): void {
  if (intentionalStops.has(worker) || reportedWorkerErrors.has(worker)) return;
  reportedWorkerErrors.add(worker);
  captureError(err, {
    area: "native:discourse",
    tags: {
      native_thread: "discourse",
      model_version: modelVersion,
      ...(exitCode != null && { exit_code: String(exitCode) }),
    },
    contexts: { native: { pendingBatches: pending.size, kind, modelVersion } },
  });
  track("native_worker_error", {
    worker: "discourse",
    kind,
    error_kind: errorKind(err),
    exit_code: exitCode ?? null,
    model_version: modelVersion,
  });
}

/** Label a batch of sentences; the answer keeps their order. */
export async function labelSentences(model: DiscourseModel, rows: DiscourseRow[]): Promise<DiscourseLabels> {
  if (rows.length === 0) return { labelIds: [], confidences: [] };
  const thread = (running ??= start(model));
  await thread.loaded;
  const id = nextBatchId++;
  return new Promise<DiscourseLabels>((resolve, reject) => {
    const done = (): void => {
      pending.delete(id);
      if (pending.size === 0) {
        clearWatchdog();
        thread.worker.unref();
        setNativeOpTag("idle");
      }
    };
    pending.set(id, {
      resolve: (labels) => {
        done();
        resolve(labels);
      },
      reject: (error) => {
        done();
        reject(error);
      },
    });
    // A batch in flight keeps the process alive until its labels are back.
    thread.worker.ref();
    armWatchdog(thread, model.manifest.version, DISCOURSE_BATCH_STALL_MS);
    setNativeOpTag("discourse:infer");
    thread.worker.postMessage({ kind: "label", id, rows } satisfies DiscourseRequest);
  });
}

/** Stop the labelling thread at shutdown; allow brief grace for active ONNX batches before terminating. */
export async function stopDiscourseThread(): Promise<void> {
  clearWatchdog();
  const thread = running;
  setNativeOpTag("idle");
  if (thread == null) return;
  intentionalStops.add(thread.worker);
  if (pending.size > 0) {
    await waitUntil(() => pending.size === 0, 300);
  }
  fail(thread, new DiscourseUnavailableError("The discourse thread was stopped"));
  await thread.worker.terminate();
}

function start(model: DiscourseModel): Running {
  let worker: Worker;
  try {
    disableOnnxRuntimeTelemetry();
    worker = createWorker();
  } catch (err) {
    throw new DiscourseUnavailableError("The discourse thread could not be started", { cause: err });
  }
  worker.unref();
  let settleLoaded: { resolve: () => void; reject: (error: Error) => void } | null = null;
  const loaded = new Promise<void>((resolve, reject) => {
    settleLoaded = { resolve, reject };
  });
  // A caller may not be waiting yet when loading fails; the failure reaches it at its next batch.
  loaded.catch(() => undefined);
  const thread: Running = {
    worker,
    loaded,
    failLoad: (error) => settleLoaded?.reject(error),
  };
  worker.on("message", (value: unknown) => {
    const parsed = discourseResponseSchema.safeParse(value);
    if (!parsed.success) {
      log.error(
        { module: "Discourse", issues: parsed.error.issues },
        "The discourse thread sent an unreadable message",
      );
      const err = new DiscourseUnavailableError("The discourse thread sent an unreadable message");
      reportDiscourseWorkerFailure(worker, "unreadable_message", err, model.manifest.version);
      fail(thread, err);
      void worker.terminate();
      return;
    }
    const message = parsed.data;
    if (message.kind === "loaded") {
      clearWatchdog();
      log.info({ module: "Discourse", version: model.manifest.version }, "Discourse model loaded");
      setNativeOpTag("idle");
      settleLoaded?.resolve();
    } else if (message.kind === "load_failed") {
      const err = new DiscourseUnavailableError(`The discourse model could not be loaded: ${message.message}`);
      reportDiscourseWorkerFailure(worker, "load_failed", err, model.manifest.version);
      invalidateDiscourseModelCache();
      void repairCorruptedModelGroup("discourse").catch((repairErr: unknown) =>
        log.debug({ module: "Discourse", err: repairErr }, "Model repair check failed"),
      );
      setNativeOpTag("idle");
      fail(thread, err);
      void worker.terminate();
    } else if (message.kind === "labels") {
      pending.get(message.id)?.resolve({ labelIds: message.labelIds, confidences: message.confidences });
    } else {
      pending.get(message.id)?.reject(new Error(message.message));
    }
  });
  worker.on("error", (error) => {
    const err = new DiscourseUnavailableError(error.message, { cause: error });
    reportDiscourseWorkerFailure(worker, "worker_error", err, model.manifest.version);
    fail(thread, err);
  });
  worker.on("exit", (code) => {
    const err = new DiscourseUnavailableError(`The discourse thread exited (code ${code})`);
    if (code !== 0) reportDiscourseWorkerFailure(worker, "worker_exit", err, model.manifest.version, code);
    fail(thread, err);
  });
  setNativeOpTag("discourse:load", { discourse_model_version: model.manifest.version });
  armWatchdog(thread, model.manifest.version, DISCOURSE_LOAD_STALL_MS);
  worker.postMessage({ kind: "load", dir: model.dir, manifest: model.manifest } satisfies DiscourseRequest);
  return thread;
}

/** A thread that failed takes its batches with it; the next batch starts a new thread. */
function fail(thread: Running, error: Error): void {
  if (running === thread) {
    running = null;
    clearWatchdog();
  }
  thread.failLoad(error);
  for (const batch of [...pending.values()]) batch.reject(error);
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
  const entry = JSON.stringify(new URL("./DiscourseWorker.ts", import.meta.url).href);
  return new Worker(`import(${tsx}).then((tsx) => { tsx.register(); return import(${entry}); })`, { eval: true });
}
