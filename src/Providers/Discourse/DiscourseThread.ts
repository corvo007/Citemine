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
import type { DiscourseModel } from "@/Providers/Discourse/DiscourseModel";
import { log } from "@/Lib/Logger";
import { disableOnnxRuntimeTelemetry } from "@/Lib/Native/OnnxRuntime";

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

let running: Running | null = null;
const pending = new Map<number, PendingBatch>();
let nextBatchId = 1;

/** Label a batch of sentences; the answer keeps their order. */
export async function labelSentences(model: DiscourseModel, rows: DiscourseRow[]): Promise<DiscourseLabels> {
  if (rows.length === 0) return { labelIds: [], confidences: [] };
  const thread = (running ??= start(model));
  await thread.loaded;
  const id = nextBatchId++;
  return new Promise<DiscourseLabels>((resolve, reject) => {
    const done = (): void => {
      pending.delete(id);
      if (pending.size === 0) thread.worker.unref();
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
    thread.worker.postMessage({ kind: "label", id, rows } satisfies DiscourseRequest);
  });
}

/** Stop the labelling thread at shutdown; batches in flight fail. */
export async function stopDiscourseThread(): Promise<void> {
  const thread = running;
  if (thread == null) return;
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
      fail(thread, new DiscourseUnavailableError("The discourse thread sent an unreadable message"));
      void worker.terminate();
      return;
    }
    const message = parsed.data;
    if (message.kind === "loaded") {
      log.info({ module: "Discourse", version: model.manifest.version }, "Discourse model loaded");
      settleLoaded?.resolve();
    } else if (message.kind === "load_failed") {
      fail(thread, new DiscourseUnavailableError(`The discourse model could not be loaded: ${message.message}`));
      void worker.terminate();
    } else if (message.kind === "labels") {
      pending.get(message.id)?.resolve({ labelIds: message.labelIds, confidences: message.confidences });
    } else {
      pending.get(message.id)?.reject(new Error(message.message));
    }
  });
  worker.on("error", (error) => fail(thread, new DiscourseUnavailableError(error.message, { cause: error })));
  worker.on("exit", (code) =>
    fail(thread, new DiscourseUnavailableError(`The discourse thread exited (code ${code})`)),
  );
  worker.postMessage({ kind: "load", dir: model.dir, manifest: model.manifest } satisfies DiscourseRequest);
  return thread;
}

/** A thread that failed takes its batches with it; the next batch starts a new thread. */
function fail(thread: Running, error: Error): void {
  if (running === thread) running = null;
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
