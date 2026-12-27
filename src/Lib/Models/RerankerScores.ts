import { z } from "zod";
import { ProviderError } from "@/Lib/Errors/ApiError";

export const indexedRerankerScoreSchema = z.object({
  index: z.number().int().nonnegative(),
  score: z.number().finite(),
});
export const rerankerUsageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative().optional(),
  total_tokens: z.number().int().nonnegative().optional(),
});
const inputTokenCountSchema = z.object({ input_tokens: z.number().int().nonnegative().optional() });
export const rerankerUsageEnvelopeSchema = z.object({
  usage: rerankerUsageSchema.optional(),
  meta: z
    .object({ tokens: inputTokenCountSchema.optional(), billed_units: inputTokenCountSchema.optional() })
    .optional(),
});

/** Missing usage is unknown; an explicitly reported zero remains a real observation. */
export function getRerankerInputTokens(envelope: z.infer<typeof rerankerUsageEnvelopeSchema>): number | null {
  return (
    envelope.usage?.prompt_tokens ??
    envelope.meta?.tokens?.input_tokens ??
    envelope.meta?.billed_units?.input_tokens ??
    envelope.usage?.total_tokens ??
    null
  );
}

/** An input-output bijection is required; sorting cannot repair repeated or missing indices. */
export function orderRerankerScores(
  rows: z.infer<typeof indexedRerankerScoreSchema>[],
  expected: number,
  provider: string,
): number[] {
  const seen = new Set<number>();
  const scores = new Array<number>(expected);
  if (rows.length !== expected) {
    throw new ProviderError(`${provider}: expected ${expected} scores, got ${rows.length}`, provider, false);
  }
  for (const row of rows) {
    if (
      !Number.isInteger(row.index) ||
      row.index < 0 ||
      row.index >= expected ||
      seen.has(row.index) ||
      !Number.isFinite(row.score)
    ) {
      throw new ProviderError(`${provider}: invalid or duplicate score index ${row.index}`, provider, false);
    }
    seen.add(row.index);
    scores[row.index] = row.score;
  }
  return scores;
}
