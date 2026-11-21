/**
 * Train the evidence / non-evidence classifier (src/Lib/EvidenceClassifier.ts) and write
 * resources/evidence-classifier.json. Local only: no API calls.
 *
 * Data (under ${DATA_DIR}/labels, made with scripts/label-evidence.ts and blind Haiku labelling):
 *   evidence-train-1.json + .llm-haiku.jsonl   training chunks (papers outside gold-1)
 *   evidence-gold-1.json  + .labels.jsonl       the user's labels, over .llm-haiku.jsonl for the rest
 * A chunk is dropped only when labelled not_evidence; partial chunks hold evidence and are kept.
 *
 * 1. Holdout check: train on train-1, set the threshold by cross-validation on train-1, report gold-1.
 * 2. Shipped model: train on train-1 + gold-1, threshold by cross-validation on both, write the file.
 * Thresholds follow the Neyman-Pearson umbrella rule: at most ALPHA of evidence dropped, with
 * probability at least 1 − DELTA, from out-of-fold evidence scores (folds by paper).
 *
 * Usage: npx tsx scripts/train-evidence-classifier.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DATA_DIR } from "@/DB/Client";
import {
  EVIDENCE_FEATURE_BUCKETS as B,
  EVIDENCE_FEATURE_VERSION,
  decodeEvidenceWeights,
  encodeEvidenceWeights,
  evidenceFeatures,
  evidenceModelSchema,
} from "@/Lib/Evidence/EvidenceClassifier";

const ALPHA = 0.01;
const DELTA = 0.05;
const EPOCHS = 12;
const LEARNING_RATE = 0.5;
const L2 = 1e-6;
const FOLDS = 5;
/** Size of each gold-1 stratum's pool when it was frozen, to weight gold-1 back to the library. */
const GOLD_POOLS: Record<string, number> = {
  pdf_first_page: 4743,
  pdf_last_chunks: 2088,
  pdf_body: 48714,
  html: 57159,
  filtered_out: 20633,
};

const itemSchema = z.object({
  id: z.string(),
  workId: z.string(),
  stratum: z.string(),
  source: z.string(),
  sourcePage: z.number().nullable(),
  chunkIndex: z.number().nullable(),
  lastChunkIndex: z.number(),
  section: z.string().nullable(),
  body: z.string(),
});
type Item = z.infer<typeof itemSchema>;
const labelSchema = z.object({ id: z.string(), label: z.enum(["evidence", "not_evidence", "partial", "skip"]) });

const labelsDir = join(DATA_DIR, "labels");
const readItems = (name: string): Item[] =>
  z.object({ items: z.array(itemSchema) }).parse(JSON.parse(readFileSync(join(labelsDir, name), "utf8"))).items;
function readLabels(...names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of names)
    for (const line of readFileSync(join(labelsDir, name), "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      const record = labelSchema.parse(JSON.parse(line));
      if (record.label !== "skip") out.set(record.id, record.label);
    }
  return out;
}

interface Example {
  item: Item;
  x: Map<number, number>;
  y: number;
}
function examples(items: Item[], labels: Map<string, string>): Example[] {
  return items.map((item) => {
    const label = labels.get(item.id);
    if (label == null) throw new Error(`no label for ${item.id}`);
    const placement = {
      fulltextSource: item.source,
      sourcePage: item.sourcePage,
      chunkIndex: item.chunkIndex,
      lastChunkIndex: item.lastChunkIndex,
      section: item.section,
    };
    return { item, x: evidenceFeatures(item.body, placement), y: label === "not_evidence" ? 1 : 0 };
  });
}

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

interface Model {
  weights: ArrayLike<number>;
  bias: number;
}

/** Logistic regression by AdaGrad; deterministic order. */
function fit(data: Example[]): Model {
  const w = new Float64Array(B + 1);
  const g2 = new Float64Array(B + 1).fill(1e-8);
  let seed = 7;
  const random = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const order = data.map((_, i) => i);
  for (let epoch = 0; epoch < EPOCHS; epoch++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j] ?? 0, order[i] ?? 0];
    }
    for (const i of order) {
      const example = data[i];
      if (example == null) continue;
      let z = w[B] ?? 0;
      for (const [k, v] of example.x) z += (w[k] ?? 0) * v;
      const g = sigmoid(z) - example.y;
      for (const [k, v] of example.x) {
        const gk = g * v + L2 * (w[k] ?? 0);
        g2[k] = (g2[k] ?? 0) + gk * gk;
        w[k] = (w[k] ?? 0) - (LEARNING_RATE * gk) / Math.sqrt(g2[k] ?? 1);
      }
      g2[B] = (g2[B] ?? 0) + g * g;
      w[B] = (w[B] ?? 0) - (LEARNING_RATE * g) / Math.sqrt(g2[B] ?? 1);
    }
  }
  return { weights: w, bias: w[B] ?? 0 };
}
/** The model as it ships, with int16 weights: every evaluation uses it, so reports describe the shipped file. */
function ship(model: Model): Model & { file: { scale: number; weights: string } } {
  const file = encodeEvidenceWeights(model.weights);
  return { weights: decodeEvidenceWeights(file.scale, file.weights), bias: model.bias, file };
}

function score(model: Model, x: Map<number, number>): number {
  let z = model.bias;
  for (const [k, v] of x) z += (model.weights[k] ?? 0) * v;
  return sigmoid(z);
}

function foldOf(workId: string): number {
  let h = 2166136261;
  for (const ch of `fold:${workId}`) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619);
  return (h >>> 0) % FOLDS;
}
/** Out-of-fold scores of the evidence examples, folds by paper. */
function outOfFoldEvidenceScores(data: Example[]): number[] {
  const scores: number[] = [];
  for (let f = 0; f < FOLDS; f++) {
    const model = ship(fit(data.filter((e) => foldOf(e.item.workId) !== f)));
    for (const e of data) if (foldOf(e.item.workId) === f && e.y === 0) scores.push(score(model, e.x));
  }
  return scores;
}

/** Neyman-Pearson umbrella threshold (Tong, Feng & Li 2018) on held-out evidence scores. */
function umbrellaThreshold(evidenceScores: number[]): number {
  const sorted = [...evidenceScores].sort((a, b) => a - b);
  const n = sorted.length;
  const logFactorial = [0];
  for (let i = 1; i <= n; i++) logFactorial.push((logFactorial[i - 1] ?? 0) + Math.log(i));
  const logPmf = (j: number): number =>
    (logFactorial[n] ?? 0) -
    (logFactorial[j] ?? 0) -
    (logFactorial[n - j] ?? 0) +
    j * Math.log(1 - ALPHA) +
    (n - j) * Math.log(ALPHA);
  let tail = 0;
  let k = n + 1;
  // Smallest k whose violation probability P(Binomial(n, 1 − α) ≥ k) is at most δ.
  for (let j = n; j >= 1; j--) {
    tail += Math.exp(logPmf(j));
    if (tail > DELTA) break;
    k = j;
  }
  if (k > n) throw new Error(`${n} held-out evidence chunks cannot bound dropped evidence at ${ALPHA} / ${DELTA}`);
  return sorted[k - 1] ?? 1;
}

function report(name: string, model: Model, threshold: number, test: Example[]): void {
  const strata = new Map<string, { n: number }>();
  for (const e of test) strata.set(e.item.stratum, { n: (strata.get(e.item.stratum)?.n ?? 0) + 1 });
  let ev = 0, evDrop = 0, ne = 0, neDrop = 0, wEv = 0, wEvDrop = 0, wNe = 0, wNeDrop = 0;
  for (const e of test) {
    const drop = score(model, e.x) > threshold;
    const w = (GOLD_POOLS[e.item.stratum] ?? 0) / (strata.get(e.item.stratum)?.n ?? 1);
    if (e.y === 1) {
      ne++;
      wNe += w;
      if (drop) {
        neDrop++;
        wNeDrop += w;
      }
    } else {
      ev++;
      wEv += w;
      if (drop) {
        evDrop++;
        wEvDrop += w;
      }
    }
  }
  console.log(
    `${name}: evidence dropped ${evDrop}/${ev}, non-evidence caught ${neDrop}/${ne}; ` +
      `library-weighted evidence lost ${((100 * wEvDrop) / wEv).toFixed(2)}%, non-evidence caught ${((100 * wNeDrop) / wNe).toFixed(1)}%`,
  );
}

const train = examples(readItems("evidence-train-1.json"), readLabels("evidence-train-1.llm-haiku.jsonl"));
const gold = examples(
  readItems("evidence-gold-1.json"),
  readLabels("evidence-gold-1.llm-haiku.jsonl", "evidence-gold-1.labels.jsonl"),
);

const holdoutThreshold = umbrellaThreshold(outOfFoldEvidenceScores(train));
report(`holdout (train-1 → gold-1, threshold ${holdoutThreshold.toFixed(3)})`, ship(fit(train)), holdoutThreshold, gold);

const all = [...train, ...gold];
const threshold = umbrellaThreshold(outOfFoldEvidenceScores(all));
const shipped = ship(fit(all));
const file = evidenceModelSchema.parse({
  featureVersion: EVIDENCE_FEATURE_VERSION,
  buckets: B,
  bias: shipped.bias,
  scale: shipped.file.scale,
  weights: shipped.file.weights,
  threshold: Number(threshold.toPrecision(6)),
  alpha: ALPHA,
  delta: DELTA,
  trainChunks: all.length,
  trainPapers: new Set(all.map((e) => e.item.workId)).size,
  trainedAt: new Date().toISOString(),
});
writeFileSync(join(import.meta.dirname, "..", "resources", "evidence-classifier.json"), JSON.stringify(file));
console.log(
  `shipped: ${all.length} chunks from ${file.trainPapers} papers, threshold ${file.threshold}`,
);
