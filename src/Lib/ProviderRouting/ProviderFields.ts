/**
 * What a provider's settings schema says about its own fields, read from Zod metadata, so code that
 * treats providers alike never names one:
 *   field `.meta({ secret: true })`   a credential — kept from the current settings when a preset is applied
 *   field `.meta({ required: true })` the provider is switched off while this field is empty
 *   object `.meta({ title })`         the provider's display name
 *   object `.meta({ publishers })`    the only DOI publishers it can serve (PDF sources; absent = any)
 * Adding a provider means describing these on its schema; nothing here or in its callers changes.
 */

import { z } from "zod";

export type ProviderFieldFlag = "secret" | "required";

interface ProviderUnion {
  readonly options: readonly z.ZodObject[];
}

/** The union member whose discriminator (`provider`, or `type` for LLM services) is `value`. */
export function providerSchema(union: ProviderUnion, value: string, discriminator = "provider"): z.ZodObject | null {
  for (const option of union.options) {
    const tag = option.shape[discriminator];
    if (tag instanceof z.ZodLiteral && tag.values.has(value)) return option;
  }
  return null;
}

/** Field names this schema marks with `flag`. */
export function flaggedFields(schema: z.ZodObject<z.ZodRawShape>, flag: ProviderFieldFlag): string[] {
  const shape: z.ZodRawShape = schema.shape;
  return Object.entries(shape).flatMap(([name, field]) => (z.globalRegistry.get(field)?.[flag] === true ? [name] : []));
}

/**
 * The publishers this provider is limited to (object `.meta({ publishers })`), or null when it serves
 * any DOI.
 */
export function servedPublishers(schema: z.ZodObject): string[] | null {
  const publishers = z.array(z.string()).optional().parse(schema.meta()?.publishers);
  return publishers ?? null;
}

/** Required fields the config leaves empty. */
export function missingRequired(schema: z.ZodObject<z.ZodRawShape>, config: object): string[] {
  const values = new Map(Object.entries(config));
  return flaggedFields(schema, "required").filter((name) => {
    const value = values.get(name);
    return value == null || value === "";
  });
}

/** `next` with the secret fields of `current` (the same provider's config in the settings being replaced). */
export function keepSecrets<U extends ProviderUnion & z.ZodType<{ provider: string }>>(
  union: U,
  next: z.output<U>,
  current: z.output<U> | undefined,
): z.output<U> {
  const schema = current != null ? providerSchema(union, next.provider) : null;
  if (current == null || schema == null) return next;
  const secret = new Set(flaggedFields(schema, "secret"));
  return union.parse({ ...next, ...Object.fromEntries(Object.entries(current).filter(([name]) => secret.has(name))) });
}
