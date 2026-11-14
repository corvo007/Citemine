/**
 * Loading the discourse model and labelling sentences with it. The labelling thread (DiscourseWorker.ts)
 * runs this; scripts/discourse-check-model.ts runs the same code to check a delivered model directory.
 * No top-level await: the SEA runs the thread's bundle as CommonJS.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { Tokenizer } from "@huggingface/tokenizers";
import { z } from "zod";
import { assembleModelInput, type ModelInput } from "@/Lib/Discourse/ModelInput";
import {
  DISCOURSE_MODEL_FILE,
  DISCOURSE_TOKENIZER_FILE,
  type DiscourseRow,
} from "@/Providers/Discourse/DiscourseProtocol";
import type { DiscourseManifest } from "@/Types/Discourse";

/** Sentences per inference call; they are sorted by length first, so a batch pads little. */
const BATCH = 32;

/** The model's input for one sentence, from the tokenizer of the model directory. */
export interface DiscourseEncoder {
  manifest: DiscourseManifest;
  encode: (text: string) => number[];
  special: { cls: number; sep: number };
}

export interface LoadedDiscourseModel extends DiscourseEncoder {
  session: InferenceSession;
  takesTokenTypes: boolean;
}

const jsonObjectSchema = z.looseObject({});
const readJson = (path: string): object => jsonObjectSchema.parse(JSON.parse(readFileSync(path, "utf8")));

export function loadDiscourseEncoder(dir: string, manifest: DiscourseManifest): DiscourseEncoder {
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
  return {
    manifest,
    encode: (text) => (text.length === 0 ? [] : tokenizer.encode(text, { add_special_tokens: false }).ids),
    special: { cls, sep },
  };
}

export async function loadDiscourseModel(
  dir: string,
  manifest: DiscourseManifest,
  threads: number,
): Promise<LoadedDiscourseModel> {
  const encoder = loadDiscourseEncoder(dir, manifest);
  const session = await InferenceSession.create(join(dir, DISCOURSE_MODEL_FILE), {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
    executionMode: "sequential",
    intraOpNumThreads: threads,
  });
  return { ...encoder, session, takesTokenTypes: session.inputNames.includes("token_type_ids") };
}

export function modelInputOf(encoder: DiscourseEncoder, row: DiscourseRow): ModelInput {
  return assembleModelInput(row, encoder.encode, encoder.manifest, encoder.special);
}

function int64Tensor(rows: number[][], width: number): Tensor {
  const data = new BigInt64Array(rows.length * width);
  rows.forEach((row, r) => row.forEach((value, c) => (data[r * width + c] = BigInt(value))));
  return new Tensor("int64", data, [rows.length, width]);
}

/** One label per sentence, in the order given, with the probability of that label after temperature scaling. */
export async function labelSentences(
  model: LoadedDiscourseModel,
  rows: DiscourseRow[],
): Promise<{ labelIds: number[]; confidences: number[] }> {
  const inputs = rows.map((row) => modelInputOf(model, row));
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
