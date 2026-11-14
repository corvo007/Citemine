/**
 * Entry of the sentence-labelling thread, started by DiscourseThread.ts. Tokenization and ONNX inference
 * run here, off the daemon's event loop, on a capped number of CPU threads.
 * No top-level await: the SEA runs this bundle as CommonJS.
 */

import { parentPort } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { Tokenizer } from "@huggingface/tokenizers";
import { z } from "zod";
import { assembleModelInput, type ModelInput } from "@/Lib/Discourse/ModelInput";
import {
  DISCOURSE_MODEL_FILE,
  DISCOURSE_TOKENIZER_FILE,
  discourseRequestSchema,
  type DiscourseRequest,
  type DiscourseResponse,
  type DiscourseRow,
} from "@/Services/Discourse/DiscourseProtocol";
import type { DiscourseManifest } from "@/Types/Discourse";

/** Sentences per inference call; they are sorted by length first, so a batch pads little. */
const BATCH = 32;
/** Leaves two cores to the rest of the machine and never takes more than four. */
const INFERENCE_THREADS = Math.min(4, Math.max(1, availableParallelism() - 2));

const port = parentPort;
if (port == null) throw new Error("DiscourseWorker runs only as a worker thread");
const send = (response: DiscourseResponse): void => port.postMessage(response);

interface Loaded {
  session: InferenceSession;
  manifest: DiscourseManifest;
  encode: (text: string) => number[];
  special: { cls: number; sep: number };
  takesTokenTypes: boolean;
}

let loading: Promise<Loaded> | null = null;

const jsonObjectSchema = z.looseObject({});
const readJson = (path: string): object => jsonObjectSchema.parse(JSON.parse(readFileSync(path, "utf8")));

async function load(dir: string, manifest: DiscourseManifest): Promise<Loaded> {
  const configPath = join(dir, "tokenizer_config.json");
  // Part lengths are cut here from the manifest's limits; a truncation or padding setting saved in the
  // tokenizer file (the trainer's, for another purpose) must not cut or pad a part first.
  const tokenizer = new Tokenizer(
    { ...readJson(join(dir, DISCOURSE_TOKENIZER_FILE)), truncation: null, padding: null },
    existsSync(configPath) ? readJson(configPath) : {},
  );
  // An empty text encodes to the two special tokens around a sentence.
  const [cls, sep, ...rest] = tokenizer.encode("").ids;
  if (cls == null || sep == null || rest.length > 0) {
    throw new Error("The discourse tokenizer does not wrap a sentence in one start and one end token");
  }
  const session = await InferenceSession.create(join(dir, DISCOURSE_MODEL_FILE), {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
    executionMode: "sequential",
    intraOpNumThreads: INFERENCE_THREADS,
  });
  return {
    session,
    manifest,
    encode: (text) => (text.length === 0 ? [] : tokenizer.encode(text, { add_special_tokens: false }).ids),
    special: { cls, sep },
    takesTokenTypes: session.inputNames.includes("token_type_ids"),
  };
}

function int64Tensor(rows: number[][], width: number): Tensor {
  const data = new BigInt64Array(rows.length * width);
  rows.forEach((row, r) => row.forEach((value, c) => (data[r * width + c] = BigInt(value))));
  return new Tensor("int64", data, [rows.length, width]);
}

async function label(model: Loaded, rows: DiscourseRow[]): Promise<{ labelIds: number[]; confidences: number[] }> {
  const inputs = rows.map((row) => assembleModelInput(row, model.encode, model.manifest, model.special));
  const order = inputs.map((_, i) => i).sort((a, b) => lengthOf(inputs[a]) - lengthOf(inputs[b]));
  const classes = model.manifest.labels.length;
  const labelIds = new Array<number>(rows.length).fill(0);
  const confidences = new Array<number>(rows.length).fill(0);

  for (let start = 0; start < order.length; start += BATCH) {
    const indexes = order.slice(start, start + BATCH);
    const batch = indexes.flatMap((i): ModelInput[] => {
      const input = inputs[i];
      return input == null ? [] : [input];
    });
    const width = Math.max(...batch.map((input) => input.inputIds.length));
    const feeds: Record<string, Tensor> = {
      input_ids: int64Tensor(
        batch.map((input) => input.inputIds),
        width,
      ),
      attention_mask: int64Tensor(
        batch.map((input) => input.inputIds.map(() => 1)),
        width,
      ),
    };
    if (model.takesTokenTypes) {
      feeds["token_type_ids"] = int64Tensor(
        batch.map((input) => input.tokenTypeIds),
        width,
      );
    }
    const logits = (await model.session.run(feeds))["logits"]?.data;
    if (!(logits instanceof Float32Array) || logits.length !== batch.length * classes) {
      throw new Error(`The discourse model did not return ${classes} scores per sentence`);
    }
    indexes.forEach((rowIndex, r) => {
      const scores = Array.from(logits.subarray(r * classes, (r + 1) * classes), Number);
      const best = scores.reduce((top, score, c) => (score > (scores[top] ?? -Infinity) ? c : top), 0);
      const peak = scores[best] ?? 0;
      // Softmax of logits / temperature, evaluated at the predicted label.
      const total = scores.reduce((sum, score) => sum + Math.exp((score - peak) / model.manifest.temperature), 0);
      labelIds[rowIndex] = best;
      confidences[rowIndex] = 1 / total;
    });
  }
  return { labelIds, confidences };
}

function lengthOf(input: ModelInput | undefined): number {
  return input?.inputIds.length ?? 0;
}

function handle(request: DiscourseRequest): void {
  if (request.kind === "load") {
    loading = load(request.dir, request.manifest);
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
    .then((loaded) => label(loaded, request.rows))
    .then(
      (result) => send({ kind: "labels", id: request.id, ...result }),
      (err: unknown) =>
        send({ kind: "error", id: request.id, message: err instanceof Error ? err.message : String(err) }),
    );
}

port.on("message", (value: unknown) => handle(discourseRequestSchema.parse(value)));
