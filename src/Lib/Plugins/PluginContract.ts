/**
 * Pure runtime contract schemas and schema-extension helpers for `@citemine/plugin-sdk`.
 */

import { z } from "zod";

export const fullTextRuleRuntimeSchema = z
  .object({
    domains: z.array(z.string().trim().min(1)).optional(),
    doiPrefixes: z
      .array(
        z
          .string()
          .trim()
          .regex(/^10\.\d{4,9}$/),
      )
      .optional(),
    endpoint: z
      .string()
      .url()
      .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
        message: "FullText rule endpoint must use http:// or https://",
      }),
    priority: z.number().finite().optional(),
  })
  .refine((r) => (r.domains?.length ?? 0) > 0 || (r.doiPrefixes?.length ?? 0) > 0, {
    message: "FullText strategy rule must specify at least one domain or doiPrefix",
  });

export function ensureBaseFields(
  schema: z.ZodObject<z.ZodRawShape>,
  defaults: z.ZodRawShape,
): z.ZodObject<z.ZodRawShape> {
  const shape = schema.shape;
  const missingEntries = Object.entries(defaults).filter(([k]) => !(k in shape));
  if (missingEntries.length === 0) return schema;
  const prevMeta = z.globalRegistry.get(schema);
  const extended = schema.extend(Object.fromEntries(missingEntries));
  if (prevMeta != null) {
    const cleaned = Object.fromEntries(Object.entries(prevMeta).filter(([k]) => k !== "id"));
    if (Object.keys(cleaned).length > 0) z.globalRegistry.add(extended, cleaned);
  }
  return extended;
}

export function mergeAbortSignal(a: AbortSignal | undefined, b: AbortSignal): AbortSignal {
  return a != null ? AbortSignal.any([a, b]) : b;
}
