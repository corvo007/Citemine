/**
 * What a sentence does in its paper, as the discourse classifier labels it, and the contract of the model
 * directory (docs/plans/2026-11-14-discourse-label-usage.md §4.2).
 */
import { z } from "zod";

/**
 * In the order of the model's logits. Stored label ids and mask bits are indexes into this list, so it only
 * ever grows at the end; a model whose manifest lists another order is refused.
 */
export const DISCOURSE_FUNCTIONS = [
  "BACKGROUND",
  "GAP",
  "OBJECTIVE",
  "METHOD",
  "RESULT",
  "INTERPRETATION",
  "LIMITATION",
  "FUTURE",
  "OTHER",
] as const;

export const discourseFunctionSchema = z.enum(DISCOURSE_FUNCTIONS);
export type DiscourseFunction = z.infer<typeof discourseFunctionSchema>;

/** The bit a passage's mask carries when one of its sentences has this label above the label's threshold. */
export function discourseBit(label: DiscourseFunction): number {
  return 1 << DISCOURSE_FUNCTIONS.indexOf(label);
}

/** The mask with the bit of each given function set. */
export function discourseMaskOf(functions: readonly DiscourseFunction[]): number {
  return functions.reduce((mask, label) => mask | discourseBit(label), 0);
}

/**
 * The functions a reader or an agent can narrow passages to, in the order they are offered: the three a
 * filter was planned for (docs/plans/2026-11-14-discourse-label-usage.md §3.4). Each is offered only while
 * its precision passes acceptance on library passages; the installed manifest's highlightByDefault lists
 * those that passed (all three since manifest 2026-11-14.2), and a model leaving one out is logged at load.
 */
export const FILTERABLE_DISCOURSE_FUNCTIONS = ["LIMITATION", "FUTURE", "GAP"] as const;
export const filterableDiscourseFunctionSchema = z.enum(FILTERABLE_DISCOURSE_FUNCTIONS);
export type FilterableDiscourseFunction = z.infer<typeof filterableDiscourseFunctionSchema>;

/** manifest.json beside the exported model; the training script writes it (scripts/discourse-train-kaggle.py). */
export const discourseManifestSchema = z.looseObject({
  version: z.string().min(1),
  labels: z.array(discourseFunctionSchema),
  /** "context": the sentence with its heading and neighbours; "single": the sentence alone. */
  input: z.enum(["context", "single"]),
  /** Token limits of the sentence, its heading, and each neighbouring sentence. */
  maxTarget: z.number().int().positive(),
  maxHeading: z.number().int().positive(),
  maxContextPart: z.number().int().positive(),
  /** Logits are divided by this before the softmax. */
  temperature: z.number().positive(),
  /** The calibrated probability a predicted label needs to count; a label without one never counts. */
  thresholds: z.partialRecord(discourseFunctionSchema, z.number().min(0).max(1)),
  /** Labels whose precision held on the locked test split: shown without the reader asking. */
  highlightByDefault: z.array(discourseFunctionSchema),
});
export type DiscourseManifest = z.infer<typeof discourseManifestSchema>;

/** Whether a prediction counts: its label has a threshold and the probability reaches it. */
export function passesThreshold(manifest: DiscourseManifest, label: DiscourseFunction, confidence: number): boolean {
  const threshold = manifest.thresholds[label];
  return threshold != null && confidence >= threshold;
}

/** One labelled sentence of a passage; offsets count UTF-16 units of the passage text a reader sees. */
export const discourseSpanSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  label: discourseFunctionSchema,
  /** The prediction reaches its label's threshold. */
  confident: z.boolean(),
});
export type DiscourseSpan = z.infer<typeof discourseSpanSchema>;

export const discourseSpansResponseSchema = z.object({
  /** Length of the text the offsets refer to; a reader showing another text must not apply them. */
  textLength: z.number().int().nonnegative(),
  highlightByDefault: z.array(discourseFunctionSchema),
  spans: z.array(discourseSpanSchema),
});
export type DiscourseSpansResponse = z.infer<typeof discourseSpansResponseSchema>;
