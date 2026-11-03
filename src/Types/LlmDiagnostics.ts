import { z } from "zod";

export const discoveredModelSchema = z.object({ id: z.string().min(1), name: z.string() });
export type DiscoveredModel = z.infer<typeof discoveredModelSchema>;
export const modelDiscoveryResponseSchema = z.object({ models: z.array(discoveredModelSchema) });
export type ModelDiscoveryResponse = z.infer<typeof modelDiscoveryResponseSchema>;

export const modelTestResponseSchema = z.object({
  model: z.string(),
  latencyMs: z.number().nonnegative(),
  text: z.string().min(1),
  finishReason: z.string(),
});
export type ModelTestResponse = z.infer<typeof modelTestResponseSchema>;

/** OpenAI-compatible relays may add names; Anthropic exposes display_name. */
export const modelListPageSchema = z.object({
  data: z.array(z.unknown()),
  has_more: z.boolean().optional(),
  last_id: z.string().nullish(),
});
export const modelListEntrySchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().nullish(),
  display_name: z.string().nullish(),
});
