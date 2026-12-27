import { z } from "zod";

export const providerFieldKindSchema = z.enum(["string", "number", "boolean", "enum"]);
export type ProviderFieldKind = z.infer<typeof providerFieldKindSchema>;

export const providerFieldDescriptorSchema = z.object({
  name: z.string().min(1),
  kind: providerFieldKindSchema,
  /** True when a numeric field requires integer values (`step=1`). */
  integer: z.boolean().optional(),
  /** Enum choices when `kind === "enum"`. */
  options: z.array(z.string()).optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]),
  secret: z.boolean(),
  required: z.boolean(),
  /** Optional inline display label for plugin-defined fields. */
  label: z.string().optional(),
  /** Optional i18n translation key for built-in fields. */
  labelKey: z.string().optional(),
});
export type ProviderFieldDescriptor = z.infer<typeof providerFieldDescriptorSchema>;

export const providerOriginSchema = z.enum(["builtin", "plugin"]);
export type ProviderOrigin = z.infer<typeof providerOriginSchema>;

export const providerUiDescriptorSchema = z.object({
  provider: z.string().min(1),
  title: z.string().min(1),
  titleKey: z.string().optional(),
  publishers: z.array(z.string()).nullable(),
  origin: providerOriginSchema,
  pluginId: z.string().optional(),
  /** Default configuration object created by `schema.parse({ provider })`. */
  defaultConfig: z.record(z.string(), z.unknown()),
  fields: z.array(providerFieldDescriptorSchema),
});
export type ProviderUiDescriptor = z.infer<typeof providerUiDescriptorSchema>;

export const referenceProviderDescriptorSchema = z.object({
  provider: z.string().min(1),
  title: z.string().min(1),
  origin: providerOriginSchema,
  pluginId: z.string().optional(),
});
export type ReferenceProviderDescriptor = z.infer<typeof referenceProviderDescriptorSchema>;

export const databaseDescriptorSchema = z.object({
  source: z.string().min(1),
  displayName: z.string().min(1),
  category: z.enum(["clinical_regulatory", "scientific"]),
  origin: providerOriginSchema,
  pluginId: z.string().optional(),
});
export type DatabaseDescriptor = z.infer<typeof databaseDescriptorSchema>;

export const providerCatalogSchema = z.object({
  registryVersion: z.number().int().nonnegative(),
  ocr: z.array(providerUiDescriptorSchema),
  search: z.array(providerUiDescriptorSchema),
  download: z.array(providerUiDescriptorSchema),
  pdfSource: z.array(providerUiDescriptorSchema),
  fullText: z.array(providerUiDescriptorSchema),
  databaseConfigs: z.array(providerUiDescriptorSchema).default([]),
  reference: z.array(referenceProviderDescriptorSchema),
  databases: z.array(databaseDescriptorSchema),
});
export type ProviderCatalog = z.infer<typeof providerCatalogSchema>;
