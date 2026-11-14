/**
 * Entry of the sentence-labelling thread, started by DiscourseThread.ts. Tokenization and ONNX inference
 * (DiscourseInference.ts) run here, off the daemon's event loop, on a capped number of CPU threads.
 * No top-level await: the SEA runs this bundle as CommonJS.
 */

import { parentPort } from "node:worker_threads";
import { availableParallelism } from "node:os";
import {
  labelSentences,
  loadDiscourseModel,
  type LoadedDiscourseModel,
} from "@/Providers/Discourse/DiscourseInference";
import {
  discourseRequestSchema,
  type DiscourseRequest,
  type DiscourseResponse,
} from "@/Providers/Discourse/DiscourseProtocol";

/** Leaves two cores to the rest of the machine and never takes more than four. */
const INFERENCE_THREADS = Math.min(4, Math.max(1, availableParallelism() - 2));

const port = parentPort;
if (port == null) throw new Error("DiscourseWorker runs only as a worker thread");
const send = (response: DiscourseResponse): void => port.postMessage(response);

let loading: Promise<LoadedDiscourseModel> | null = null;

function handle(request: DiscourseRequest): void {
  if (request.kind === "load") {
    loading = loadDiscourseModel(request.dir, request.manifest, INFERENCE_THREADS);
    loading.then(
      () => send({ kind: "loaded" }),
      (err: unknown) => send({ kind: "load_failed", message: err instanceof Error ? err.message : String(err) }),
    );
    return;
  }
  const model = loading;
  if (model == null) {
    send({ kind: "error", id: request.id, message: "The discourse thread was asked to label before loading a model" });
    return;
  }
  model
    .then((loaded) => labelSentences(loaded, request.rows))
    .then(
      (result) => send({ kind: "labels", id: request.id, ...result }),
      (err: unknown) =>
        send({ kind: "error", id: request.id, message: err instanceof Error ? err.message : String(err) }),
    );
}

port.on("message", (value: unknown) => handle(discourseRequestSchema.parse(value)));
