/**
 * src/Services/Discourse/DiscourseWorker.ts — Dedicated Worker Thread for local INT8
 * Discourse Turbo ONNX inference. Runs completely off the main Node.js event loop.
 */

import { parentPort } from "node:worker_threads";
import * as ort from "onnxruntime-node";
import os from "node:os";
import { DiscourseTokenizer } from "./DiscourseTokenizer";

let session: ort.InferenceSession | null = null;
let tokenizer: DiscourseTokenizer | null = null;

interface WorkerInitMsg {
  kind: "init";
  modelPath: string;
  tokenizerPath: string;
}

interface WorkerSentenceInput {
  viewId: string;
  sentenceIdx: number;
  quintile: number;
  charStart: number;
  charEnd: number;
  formattedText: string;
}

interface WorkerClassifyMsg {
  kind: "classify";
  id: number;
  workId: string;
  sentences: WorkerSentenceInput[];
}

export interface WorkerSpanResult {
  viewId: string;
  sentenceIdx: number;
  quintile: number;
  labelId: number;
  confidence: number;
  charStart: number;
  charEnd: number;
}

async function init(modelPath: string, tokenizerPath: string): Promise<void> {
  tokenizer = new DiscourseTokenizer(tokenizerPath);

  // Configure CPU threads: cap at Math.min(4, Math.max(1, os.cpus().length - 2))
  // to avoid consuming 100% CPU cores and starving OS/UI rendering.
  const intraThreads = Math.min(4, Math.max(1, os.cpus().length - 2));

  const options: ort.InferenceSession.SessionOptions = {
    graphOptimizationLevel: "all",
    intraOpNumThreads: intraThreads,
    executionMode: "sequential",
  };

  // Apple Silicon ARM NEON INT8 runs at 4.0ms/sent natively on CPU without CoreML subgraph compile delay
  session = await ort.InferenceSession.create(modelPath, {
    ...options,
    executionProviders: ["cpu"],
  });
}

async function classify(msg: WorkerClassifyMsg): Promise<void> {
  if (!session || !tokenizer) {
    throw new Error("DiscourseWorker not initialized");
  }

  const { id, workId, sentences } = msg;
  const started = performance.now();
  const batchSize = 32;
  const results: WorkerSpanResult[] = [];
  const numClasses = 15;

  for (let i = 0; i < sentences.length; i += batchSize) {
    const chunk = sentences.slice(i, i + batchSize);
    const formattedTexts = chunk.map((s) => s.formattedText);

    // 1. Tokenize batch with dynamic padding
    const batch = tokenizer.batchEncode(formattedTexts);
    const N = batch.inputIds.length;
    const L = batch.batchLength;

    const flatInputIds = new BigInt64Array(N * L);
    const flatAttentionMask = new BigInt64Array(N * L);

    for (let r = 0; r < N; r++) {
      const rowIds = batch.inputIds[r];
      const rowMask = batch.attentionMask[r];
      if (!rowIds || !rowMask) continue;

      for (let c = 0; c < L; c++) {
        flatInputIds[r * L + c] = BigInt(rowIds[c] ?? 0);
        flatAttentionMask[r * L + c] = BigInt(rowMask[c] ?? 0);
      }
    }

    // 2. Run INT8 ONNX inference
    const feeds = {
      input_ids: new ort.Tensor("int64", flatInputIds, [N, L]),
      attention_mask: new ort.Tensor("int64", flatAttentionMask, [N, L]),
    };

    const out = await session.run(feeds);
    const logitsTensor = out["logits"];
    if (!logitsTensor) throw new Error("ONNX model output missing 'logits'");
    const logits = logitsTensor.data as Float32Array;

    // 3. Argmax & Softmax per sentence
    for (let r = 0; r < N; r++) {
      const row = logits.subarray(r * numClasses, (r + 1) * numClasses);
      let maxLogit = -Infinity;
      for (let c = 0; c < numClasses; c++) {
        const val = row[c] ?? -Infinity;
        if (val > maxLogit) maxLogit = val;
      }

      let sumExp = 0;
      for (let c = 0; c < numClasses; c++) {
        sumExp += Math.exp((row[c] ?? -Infinity) - maxLogit);
      }

      let bestClass = 0;
      let bestProb = 0;
      for (let c = 0; c < numClasses; c++) {
        const prob = Math.exp((row[c] ?? -Infinity) - maxLogit) / sumExp;
        if (prob > bestProb) {
          bestProb = prob;
          bestClass = c;
        }
      }

      const orig = chunk[r];
      if (!orig) continue;

      results.push({
        viewId: orig.viewId,
        sentenceIdx: orig.sentenceIdx,
        quintile: orig.quintile,
        labelId: bestClass,
        confidence: Number(bestProb.toFixed(4)),
        charStart: orig.charStart,
        charEnd: orig.charEnd,
      });
    }
  }

  const durationMs = performance.now() - started;

  parentPort?.postMessage({
    kind: "results",
    id,
    workId,
    results,
    durationMs,
  });
}

parentPort?.on("message", async (msg: WorkerInitMsg | WorkerClassifyMsg) => {
  try {
    if (msg.kind === "init") {
      await init(msg.modelPath, msg.tokenizerPath);
      parentPort?.postMessage({ kind: "ready" });
      return;
    }

    if (msg.kind === "classify") {
      await classify(msg);
    }
  } catch (err) {
    parentPort?.postMessage({
      kind: "error",
      id: "id" in msg ? msg.id : -1,
      error: (err as Error).message,
    });
  }
});
