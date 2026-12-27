import { z } from "zod";
import { discourseManifestSchema } from "@/Types/Discourse";

/**
 * Messages between the main thread (DiscourseThread.ts) and the labelling thread (DiscourseWorker.ts).
 * The thread loads one model at its first message and answers each batch of sentences with one label and
 * one probability per sentence, in the order sent.
 */

/** Files of the model directory, beside manifest.json. */
export const DISCOURSE_MODEL_FILE = "discourse.int8.onnx";
export const DISCOURSE_TOKENIZER_FILE = "tokenizer.json";

export const discourseRowSchema = z.object({
  text: z.string(),
  heading: z.string(),
  prev: z.string(),
  next: z.string(),
});
export type DiscourseRow = z.infer<typeof discourseRowSchema>;

export const discourseRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("load"), dir: z.string(), manifest: discourseManifestSchema }),
  z.object({ kind: z.literal("label"), id: z.number(), rows: z.array(discourseRowSchema) }),
]);
export type DiscourseRequest = z.infer<typeof discourseRequestSchema>;

export const discourseResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("loaded") }),
  z.object({ kind: z.literal("load_failed"), message: z.string() }),
  z.object({
    kind: z.literal("labels"),
    id: z.number(),
    /** Index of the predicted label in the manifest's label order. */
    labelIds: z.array(z.number().int().nonnegative()),
    /** Probability of the predicted label after temperature scaling. */
    confidences: z.array(z.number()),
  }),
  z.object({ kind: z.literal("error"), id: z.number(), message: z.string() }),
]);
export type DiscourseResponse = z.infer<typeof discourseResponseSchema>;
