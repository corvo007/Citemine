/**
 * What a provider's settings schema says about its own fields, read from Zod metadata, so code that
 * treats providers alike never names one:
 *   field `.meta({ secret: true })`       a credential — kept from the current settings when a preset is applied
 *   field `.meta({ required: true })`     the provider is switched off while this field is empty
 *   field `.meta({ label, labelKey })`    optional UI field label / i18n key
 *   object `.meta({ title, titleKey })`   the provider's display name / i18n key
 *   object `.meta({ publishers })`        the only DOI publishers it can serve (PDF sources; absent = any)
 *   object `.meta({ abstractRank })`      search-source abstract preference rank (lower = higher trust)
 * Adding a provider means describing these on its schema; nothing here or in its callers changes.
 */

import { z, type GlobalMeta } from "zod";
import {
  providerUiDescriptorSchema,
  type ProviderFieldDescriptor,
  type ProviderOrigin,
  type ProviderUiDescriptor,
} from "@/Types/ProviderCatalog";

export type ProviderFieldFlag = "secret" | "required";

export interface ProviderUnion {
  readonly options: readonly z.ZodObject[];
}

/** The literal `provider` (or `type`) value declared by an object schema, or null if not a single literal. */
export function literalDiscriminator(schema: z.ZodObject<z.ZodRawShape>, discriminator = "provider"): string | null {
  const tag = schema.shape[discriminator];
  if (tag instanceof z.ZodLiteral && tag.values.size === 1) {
    const first = [...tag.values][0];
    return typeof first === "string" ? first : null;
  }
  return null;
}

/** The union member whose discriminator (`provider`, or `type` for LLM services) is `value`. */
export function providerSchema(union: ProviderUnion, value: string, discriminator = "provider"): z.ZodObject | null {
  for (const option of union.options) {
    const tag = option.shape[discriminator];
    if (tag instanceof z.ZodLiteral && tag.values.has(value)) return option;
  }
  return null;
}

/**
 * Unwrap wrapper layers (`ZodDefault`, `ZodOptional`, `ZodNullable`, `ZodReadonly`, `ZodPipe`) while
 * merging `z.globalRegistry` metadata from outer to inner so `.meta().default()` and `.default().meta()`
 * behave identically.
 */
function inspectField(field: z.ZodType): { inner: z.ZodType; hasDefault: boolean; meta: Record<string, unknown> } {
  const mergedMeta: Record<string, unknown> = {};
  let current: z.ZodType = field;
  let hasDefault = false;

  for (let depth = 0; depth < 8; depth++) {
    const layerMeta: GlobalMeta | undefined = z.globalRegistry.get(current);
    if (layerMeta != null) {
      for (const [k, v] of Object.entries(layerMeta)) {
        if (!(k in mergedMeta) && v !== undefined) mergedMeta[k] = v;
      }
    }
    if (current instanceof z.ZodDefault) {
      hasDefault = true;
      current = current.unwrap() as z.ZodType;
    } else if (
      current instanceof z.ZodOptional ||
      current instanceof z.ZodNullable ||
      current instanceof z.ZodReadonly
    ) {
      current = current.unwrap() as z.ZodType;
    } else if (current instanceof z.ZodPipe) {
      current = current.in as z.ZodType;
    } else {
      break;
    }
  }
  return { inner: current, hasDefault, meta: mergedMeta };
}

/**
 * Strip `.meta({ id })` from a plugin schema and every reachable inner Zod node so `z.globalRegistry._idmap`
 * (which holds strong references, unlike `_map`'s `WeakMap`) never retains unloaded plugin schemas or closures.
 */
export function sanitizePluginSchemaMeta<S extends z.ZodType>(schema: S): S {
  const visited = new Set<z.ZodType>();
  const walk = (node: z.ZodType | undefined): void => {
    if (node == null || visited.has(node)) return;
    visited.add(node);

    const meta = z.globalRegistry.get(node);
    if (meta != null && "id" in meta) {
      const rest = Object.fromEntries(Object.entries(meta).filter(([k]) => k !== "id"));
      z.globalRegistry.remove(node);
      if (Object.keys(rest).length > 0) z.globalRegistry.add(node, rest);
    }

    if (node instanceof z.ZodObject) {
      const shape: z.ZodRawShape = node.shape;
      for (const child of Object.values(shape)) walk(child as z.ZodType);
    } else if (
      node instanceof z.ZodDefault ||
      node instanceof z.ZodOptional ||
      node instanceof z.ZodNullable ||
      node instanceof z.ZodReadonly ||
      node instanceof z.ZodArray
    ) {
      walk(node.unwrap() as z.ZodType);
    } else if (node instanceof z.ZodPipe) {
      walk(node.in as z.ZodType);
      walk(node.out as z.ZodType);
    } else if (node instanceof z.ZodUnion || node instanceof z.ZodDiscriminatedUnion) {
      for (const opt of node.options) walk(opt as z.ZodType);
    }
  };

  walk(schema);
  return schema;
}

/** Field names this schema marks with `flag` (across any wrapper order). */
export function flaggedFields(schema: z.ZodObject<z.ZodRawShape>, flag: ProviderFieldFlag): string[] {
  const shape: z.ZodRawShape = schema.shape;
  return Object.entries(shape).flatMap(([name, field]) =>
    inspectField(field as z.ZodType).meta[flag] === true ? [name] : [],
  );
}

/**
 * The publishers this provider is limited to (object `.meta({ publishers })`), or null when it serves
 * any DOI.
 */
export function servedPublishers(schema: z.ZodObject): string[] | null {
  const publishers = z.array(z.string()).optional().parse(schema.meta()?.["publishers"]);
  return publishers ?? null;
}

/** Search-source abstract trust rank (`lower = more trusted`), or `null` when unspecified. */
export function abstractRankOf(schema: z.ZodObject): number | null {
  const rank = z.number().optional().parse(schema.meta()?.["abstractRank"]);
  return rank ?? null;
}

/** Display title declared on the provider schema (`.meta({ title })`), falling back to `fallback`. */
export function providerTitle(schema: z.ZodObject | null, fallback: string): string {
  const title = schema?.meta()?.title;
  return typeof title === "string" && title.length > 0 ? title : fallback;
}

/** Prose/report display name declared on the schema (`.meta({ reportTitle })` or `.meta({ title })`). */
export function providerReportTitle(schema: z.ZodObject | null, fallback: string): string {
  const reportTitle = schema?.meta()?.["reportTitle"];
  if (typeof reportTitle === "string" && reportTitle.length > 0) return reportTitle;
  return providerTitle(schema, fallback);
}

/** Required fields the config leaves empty. */
export function missingRequired(schema: z.ZodObject<z.ZodRawShape>, config: object): string[] {
  const values = new Map(Object.entries(config));
  return flaggedFields(schema, "required").filter((name) => {
    const value = values.get(name);
    return value == null || value === "";
  });
}

/**
 * `next` with the secret fields of `current` (the same provider's config in the settings being replaced).
 * When `schema` is unavailable (an unloaded plugin tombstone), falls back to `fallbackSecretNames` or
 * preserves all non-empty string fields from `current` except `provider`.
 */
export function keepSecrets<T extends { provider: string }>(
  union: ProviderUnion,
  next: T,
  current: T | undefined,
  parseItem?: (val: unknown) => T,
  fallbackSecretNames?: readonly string[],
): T {
  if (current == null) return next;
  const schema = providerSchema(union, next.provider);
  const secret =
    schema != null
      ? new Set(flaggedFields(schema, "secret"))
      : new Set(
          fallbackSecretNames != null && fallbackSecretNames.length > 0
            ? fallbackSecretNames
            : Object.entries(current).flatMap(([k, v]) => (k !== "provider" && typeof v === "string" ? [k] : [])),
        );
  const merged = {
    ...next,
    ...Object.fromEntries(Object.entries(current).filter(([name]) => secret.has(name))),
  };
  if (parseItem != null) return parseItem(merged);
  return schema != null ? (schema.parse(merged) as T) : merged;
}

/**
 * Extract a JSON-serializable UI form descriptor from a provider's `z.ZodObject` schema.
 * Also acts as a load-time contract validator for runtime plugin schemas: every field other than
 * `provider` must carry a `.default()` and resolve to a flat primitive (`string`, `number`, `boolean`, `enum`).
 */
export function extractProviderUiDescriptor(
  schema: z.ZodObject<z.ZodRawShape>,
  origin: ProviderOrigin = "builtin",
  pluginId?: string,
): ProviderUiDescriptor {
  const provider = literalDiscriminator(schema, "provider");
  if (provider == null || provider.length === 0) {
    throw new Error('Provider schema must declare `provider: z.literal("<id>")`');
  }
  const rawDefaults = schema.parse({ provider });
  if (rawDefaults == null || typeof rawDefaults !== "object" || Array.isArray(rawDefaults)) {
    throw new Error(`Provider "${provider}" schema did not parse into an object`);
  }
  const defaultConfig = Object.fromEntries(Object.entries(rawDefaults));
  const objMeta = schema.meta() ?? {};
  const title = typeof objMeta.title === "string" && objMeta.title.length > 0 ? objMeta.title : provider;
  const titleKey = typeof objMeta["titleKey"] === "string" ? objMeta["titleKey"] : undefined;

  const shape: z.ZodRawShape = schema.shape;
  if (!("enabled" in shape)) {
    throw new Error(`Provider "${provider}" schema must include an \`enabled: z.boolean().default(...)\` field`);
  }
  const enabledInfo = inspectField(shape["enabled"] as z.ZodType);
  if (!(enabledInfo.inner instanceof z.ZodBoolean) || typeof defaultConfig["enabled"] !== "boolean") {
    throw new Error(`Provider "${provider}" field "enabled" must be a boolean with a boolean .default()`);
  }
  if ("timeoutMs" in shape) {
    const timeoutInfo = inspectField(shape["timeoutMs"] as z.ZodType);
    const timeoutVal = defaultConfig["timeoutMs"];
    if (!(timeoutInfo.inner instanceof z.ZodNumber) || typeof timeoutVal !== "number" || timeoutVal <= 0) {
      throw new Error(`Provider "${provider}" field "timeoutMs" must be a positive number`);
    }
  }
  if ("skipHeadValidation" in shape) {
    const skipInfo = inspectField(shape["skipHeadValidation"] as z.ZodType);
    if (!(skipInfo.inner instanceof z.ZodBoolean) || typeof defaultConfig["skipHeadValidation"] !== "boolean") {
      throw new Error(`Provider "${provider}" field "skipHeadValidation" must be a boolean`);
    }
  }

  const fields: ProviderFieldDescriptor[] = [];
  for (const [name, rawField] of Object.entries(shape)) {
    if (name === "provider" || name === "enabled") continue;
    const { inner, hasDefault, meta } = inspectField(rawField as z.ZodType);
    if (!hasDefault) {
      throw new Error(`Provider "${provider}" field "${name}" must specify a .default() value`);
    }
    const defaultValue = defaultConfig[name];
    if (typeof defaultValue !== "string" && typeof defaultValue !== "number" && typeof defaultValue !== "boolean") {
      throw new Error(`Provider "${provider}" field "${name}" default must be string, number, or boolean`);
    }

    const secret = meta["secret"] === true;
    const required = meta["required"] === true;
    const label = typeof meta["label"] === "string" ? meta["label"] : undefined;
    const labelKey = typeof meta["labelKey"] === "string" ? meta["labelKey"] : undefined;

    if (inner instanceof z.ZodEnum) {
      if (secret) {
        throw new Error(`Provider "${provider}" enum field "${name}" cannot be marked secret`);
      }
      const options = inner.options.map(String);
      fields.push({ name, kind: "enum", options, defaultValue, secret, required, label, labelKey });
    } else if (inner instanceof z.ZodBoolean || typeof defaultValue === "boolean") {
      if (secret) {
        throw new Error(`Provider "${provider}" boolean field "${name}" cannot be marked secret`);
      }
      fields.push({ name, kind: "boolean", defaultValue, secret, required, label, labelKey });
    } else if (inner instanceof z.ZodNumber || typeof defaultValue === "number") {
      if (secret) {
        throw new Error(`Provider "${provider}" numeric field "${name}" cannot be marked secret`);
      }
      const integer = inner instanceof z.ZodNumber ? inner.isInt : Number.isInteger(defaultValue);
      fields.push({ name, kind: "number", integer, defaultValue, secret, required, label, labelKey });
    } else {
      fields.push({ name, kind: "string", defaultValue, secret, required, label, labelKey });
    }
  }

  return providerUiDescriptorSchema.parse({
    provider,
    title,
    ...(titleKey != null ? { titleKey } : {}),
    publishers: servedPublishers(schema),
    origin,
    ...(pluginId != null ? { pluginId } : {}),
    defaultConfig,
    fields,
  });
}
