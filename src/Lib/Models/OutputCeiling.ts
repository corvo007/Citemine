/**
 * How much one response may actually carry, learned from the endpoint cutting one off.
 *
 * Requests leave `max_tokens` unset on purpose, so what binds a reply's length is the endpoint's
 * own default — not the catalog's `max_completion_tokens`, which for some models restates the
 * context window (DeepSeek V4.1 Flash is listed at 943,718 while the gateway ends every reply at
 * 8,192). A caller that sizes its requested output from the catalog number therefore asks for more
 * than the endpoint will ever return, and the reply comes back cut off mid-text. A truncated call
 * reports where it stopped; later callers for the same model size their output against that.
 */

const ceilings = new Map<string, number>();

/** Record a reply the endpoint ended at its output limit. */
export function recordOutputTruncation(model: string, outputTokens: number): void {
  if (outputTokens <= 0) return;
  const seen = ceilings.get(model);
  // The largest cut wins: a reply truncated early because the input filled the context window says
  // nothing about how long a reply the endpoint allows.
  if (seen == null || outputTokens > seen) ceilings.set(model, outputTokens);
}

/** The observed ceiling for this model, or null while no reply of its has been cut off. */
export function observedOutputCeiling(model: string): number | null {
  return ceilings.get(model) ?? null;
}
