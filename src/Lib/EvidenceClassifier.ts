/**
 * Is a text chunk evidence? A logistic regression over hashed character and word n-grams of the chunk plus its
 * place in the paper (source, first page, position, length, section heading). It replaces hand-written
 * non-evidence patterns that needed a patch per publisher: on the user's gold set it catches 95% of
 * non-evidence and drops 1.4% of evidence, against 47% and 5.0% for the patterns
 * (docs/research/2026-11-10-evidence-classifier-research.md §9).
 *
 * scripts/train-evidence-classifier.ts trains it with these same features and writes the weights and the drop
 * threshold to resources/evidence-classifier.json. The model holds hashed weights only, no source text, and
 * does not depend on the embedding model.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { resolveResource } from "@/Lib/Paths";

/** Bumped whenever feature extraction changes; the model file must have been trained with the same version. */
export const EVIDENCE_FEATURE_VERSION = "ngram-structure-v1";
export const EVIDENCE_FEATURE_BUCKETS = 1 << 18;

/** Where a chunk sits in its paper. Every field may be unknown (null), e.g. for an unmappable view. */
export const chunkPlacementSchema = z.object({
  /** works.fulltext_source: "pdf_ocr" is PDF extraction; anything else is structured text. */
  fulltextSource: z.string().nullable(),
  sourcePage: z.number().nullable(),
  chunkIndex: z.number().nullable(),
  lastChunkIndex: z.number().nullable(),
  section: z.string().nullable(),
  language: z.string().nullable().optional(),
});
export type ChunkPlacement = z.infer<typeof chunkPlacementSchema>;

export const UNKNOWN_PLACEMENT: ChunkPlacement = {
  fulltextSource: null,
  sourcePage: null,
  chunkIndex: null,
  lastChunkIndex: null,
  section: null,
  language: null,
};

/**
 * Whether a language code represents a Latin-script language.
 * Non-Latin languages (e.g. Chinese, Japanese, Korean, Russian, Arabic) are not supported
 * by this n-gram classifier and must not be filtered by it.
 */
export function isLatinLanguageCode(code: string | null | undefined): boolean {
  if (code == null || code.length === 0) return true;
  const lower = code.toLowerCase().trim();
  const nonLatinCodes = new Set([
    "zh",
    "chi",
    "zho",
    "ja",
    "jpn",
    "ko",
    "kor",
    "ru",
    "rus",
    "ar",
    "ara",
    "he",
    "heb",
    "fa",
    "fas",
    "per",
    "hi",
    "hin",
    "bn",
    "ben",
    "th",
    "tha",
    "el",
    "ell",
    "gre",
    "uk",
    "ukr",
    "be",
    "bel",
    "bg",
    "bul",
  ]);
  const prefix = lower.split(/[-_]/)[0] ?? lower;
  return !nonLatinCodes.has(prefix) && !nonLatinCodes.has(lower);
}

/**
 * Whether the text is primarily in Latin script.
 * The n-gram evidence classifier was trained purely on Latin-script (English) papers.
 * Non-Latin text (CJK, Cyrillic, Arabic, etc.) is out-of-domain and must not be
 * judged or filtered by this model.
 */
export function isLatinScriptLanguage(text: string): boolean {
  let latin = 0;
  let nonLatin = 0;
  for (const char of text) {
    if (/\p{L}/u.test(char)) {
      if (/\p{Script=Latin}/u.test(char)) {
        latin++;
      } else {
        nonLatin++;
      }
    }
  }
  // If non-Latin letters constitute a non-trivial portion (> 10% of letters), it's not a Latin-script text.
  if (nonLatin > 0 && nonLatin / (latin + nonLatin) > 0.1) return false;
  // If there are letters and Latin dominates, it is Latin script.
  if (latin > 0) return true;
  // If there are no letters at all (pure numbers/symbols): check if any CJK/non-Latin script symbols exist.
  return !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}]/u.test(
    text,
  );
}

const MAX_FEATURE_CHARS = 1500;

function bucket(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) & (EVIDENCE_FEATURE_BUCKETS - 1);
}

/** Sparse, L2-normalised features: bucket → value. Shared by training and inference. */
export function evidenceFeatures(body: string, placement: ChunkPlacement): Map<number, number> {
  const counts = new Map<number, number>();
  const add = (key: string, weight = 1): void => {
    const b = bucket(key);
    counts.set(b, (counts.get(b) ?? 0) + weight);
  };
  const text = body.slice(0, MAX_FEATURE_CHARS);
  const lower = text.toLowerCase().replace(/\s+/g, " ");
  for (let n = 3; n <= 5; n++) for (let i = 0; i + n <= lower.length; i++) add(`c${n}:${lower.slice(i, i + n)}`);
  const words = lower.match(/[\p{L}\p{N}@©]+/gu) ?? [];
  words.forEach((word, i) => {
    add(`w:${word}`);
    if (i > 0) add(`b:${words[i - 1] ?? ""} ${word}`);
  });

  const structure = (key: string): void => add(`S:${key}`, 3);
  const pdf = placement.fulltextSource === "pdf_ocr";
  structure(`src=${pdf ? "pdf" : "html"}`);
  if (pdf && placement.sourcePage === 1) structure("page1");
  const { chunkIndex, lastChunkIndex } = placement;
  if (chunkIndex != null && lastChunkIndex != null && lastChunkIndex > 0) {
    structure(`pos=${Math.min(9, Math.floor((10 * chunkIndex) / (lastChunkIndex + 1)))}`);
    if (chunkIndex >= lastChunkIndex - 4) structure("last5");
    if (chunkIndex <= 3) structure("first4");
  }
  structure(`len=${Math.min(12, Math.floor(Math.log2(text.length + 1)))}`);
  const sectionWords = placement.section?.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (sectionWords.length > 0) for (const word of sectionWords) add(`sec:${word}`, 2);
  else structure("nosec");
  if (/@[\w.-]+\.\w+/.test(text)) structure("email");
  if (/©|copyright|licen[cs]e/i.test(text)) structure("copyright");
  if (/doi[:.\s]|10\.\d{4,9}\//i.test(text)) structure("doi");
  if (/https?:\/\//.test(text)) structure("url");
  const digitShare = (text.match(/\d/g) ?? []).length / Math.max(1, text.length);
  structure(`dig=${Math.min(5, Math.floor(digitShare * 20))}`);
  const capitalShare = words.length > 0 ? (text.match(/\b[A-Z][a-z]+/g) ?? []).length / words.length : 0;
  structure(`caps=${Math.min(5, Math.floor(capitalShare * 10))}`);
  if (/^\p{Ll}/u.test(text.trim())) structure("startsLower");
  if (/[.!?。)]\s*$/.test(text.trim())) structure("endsSentence");

  let norm = 0;
  for (const [key, value] of counts) {
    const damped = Math.log1p(value);
    counts.set(key, damped);
    norm += damped * damped;
  }
  const scale = norm > 0 ? 1 / Math.sqrt(norm) : 1;
  for (const [key, value] of counts) counts.set(key, value * scale);
  return counts;
}

export const evidenceModelSchema = z.object({
  featureVersion: z.literal(EVIDENCE_FEATURE_VERSION),
  buckets: z.literal(EVIDENCE_FEATURE_BUCKETS),
  bias: z.number(),
  /** Weight of one int16 step. */
  scale: z.number().positive(),
  /** Every bucket's weight as little-endian int16, base64 (0.7 MB instead of 3.7 MB of JSON numbers). */
  weights: z.string(),
  /** Drop when the score exceeds it: Neyman-Pearson bound on dropped evidence. */
  threshold: z.number().gt(0).lt(1),
  alpha: z.number(),
  delta: z.number(),
  trainChunks: z.number().int(),
  trainPapers: z.number().int(),
  trainedAt: z.string(),
});
export type EvidenceModel = z.infer<typeof evidenceModelSchema>;

/** Quantise one weight per bucket to int16 for the model file; the trainer evaluates the decoded weights. */
export function encodeEvidenceWeights(weights: ArrayLike<number>): { scale: number; weights: string } {
  let max = 0;
  for (let k = 0; k < EVIDENCE_FEATURE_BUCKETS; k++) max = Math.max(max, Math.abs(weights[k] ?? 0));
  const scale = max > 0 ? max / 32767 : 1;
  const steps = new Int16Array(EVIDENCE_FEATURE_BUCKETS);
  for (let k = 0; k < EVIDENCE_FEATURE_BUCKETS; k++) steps[k] = Math.round((weights[k] ?? 0) / scale);
  return { scale, weights: Buffer.from(steps.buffer).toString("base64") };
}

export function decodeEvidenceWeights(scale: number, encoded: string): Float32Array {
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length !== EVIDENCE_FEATURE_BUCKETS * 2) throw new Error("evidence classifier weights have the wrong size");
  const steps = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  return Float32Array.from(steps, (step) => step * scale);
}

interface LoadedModel {
  bias: number;
  weights: Float32Array;
  threshold: number;
}
let loaded: LoadedModel | null = null;

/** Loaded on first use; a missing or mismatched model file fails loudly instead of letting every chunk pass. */
function model(): LoadedModel {
  if (loaded != null) return loaded;
  const file = evidenceModelSchema.parse(
    JSON.parse(readFileSync(resolveResource("evidence-classifier.json"), "utf-8")),
  );
  loaded = { bias: file.bias, weights: decodeEvidenceWeights(file.scale, file.weights), threshold: file.threshold };
  return loaded;
}

/** Probability that the chunk is not evidence. Restricted to Latin-script languages. */
export function nonEvidenceScore(body: string, placement: ChunkPlacement): number {
  if (!isLatinLanguageCode(placement.language)) return 0;
  if (!isLatinScriptLanguage(body)) return 0;
  const { bias, weights } = model();
  let z = bias;
  for (const [index, value] of evidenceFeatures(body, placement)) z += (weights[index] ?? 0) * value;
  return 1 / (1 + Math.exp(-z));
}

/** Above the trained threshold: dropped from evidence. */
export function isLikelyNonEvidence(body: string, placement: ChunkPlacement): boolean {
  return nonEvidenceScore(body, placement) > model().threshold;
}

/**
 * Ingestion skips the view, and so the embedding, of text scored above this; stricter than the retrieval threshold.
 * Held out on gold-1 it lies above 0.22% of evidence and 81% of non-evidence (user's choice, 11-10). The object
 * itself is stored, so text skipped here comes back by projecting again if the model or the threshold changes.
 */
export const INGEST_SKIP_THRESHOLD = 0.95;

export function isSurelyNonEvidence(body: string, placement: ChunkPlacement): boolean {
  return nonEvidenceScore(body, placement) > Math.max(INGEST_SKIP_THRESHOLD, model().threshold);
}
