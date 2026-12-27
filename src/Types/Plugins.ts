import { z } from "zod";
import { providerCatalogSchema } from "@/Types/ProviderCatalog";

export const PLUGIN_HOST_API_VERSION = "1.0" as const;

export const pluginIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "Plugin ID must be lowercase alphanumeric, hyphen, or underscore");
export type PluginId = z.infer<typeof pluginIdSchema>;

/**
 * Raw manifest envelope parsed first so an unsupported `apiVersion` can be quarantined cleanly as
 * `status: "incompatible"` rather than a generic malformed-JSON error.
 */
export const pluginManifestEnvelopeSchema = z
  .object({
    $schema: z.string().optional(),
    id: pluginIdSchema,
    name: z.string().min(1).max(80),
    version: z.string().min(1).max(40),
    apiVersion: z.string().min(1).max(20),
    description: z.string().max(300).default(""),
    author: z.string().max(80).default(""),
    main: z.literal("main.cjs").default("main.cjs"),
  })
  .strict();
export type PluginManifestEnvelope = z.infer<typeof pluginManifestEnvelopeSchema>;

export const pluginManifestSchema = pluginManifestEnvelopeSchema.extend({
  apiVersion: z.literal(PLUGIN_HOST_API_VERSION),
});
export type PluginManifest = z.infer<typeof pluginManifestSchema>;

export const pluginRegisteredProvidersSchema = z.object({
  ocr: z.array(z.string()),
  search: z.array(z.string()),
  download: z.array(z.string()),
  pdfSource: z.array(z.string()),
  fullText: z.array(z.string()),
  reference: z.array(z.string()),
  databases: z.array(z.string()),
});
export type PluginRegisteredProviders = z.infer<typeof pluginRegisteredProvidersSchema>;

export const EMPTY_PLUGIN_REGISTERED_PROVIDERS: PluginRegisteredProviders = {
  ocr: [],
  search: [],
  download: [],
  pdfSource: [],
  fullText: [],
  reference: [],
  databases: [],
};

export const pluginStatusSchema = z.enum(["active", "disabled", "error", "incompatible"]);
export type PluginStatus = z.infer<typeof pluginStatusSchema>;

export const pluginInfoSchema = z.object({
  id: pluginIdSchema,
  name: z.string(),
  version: z.string(),
  apiVersion: z.string(),
  description: z.string(),
  author: z.string(),
  enabled: z.boolean(),
  status: pluginStatusSchema,
  isSymlink: z.boolean(),
  registeredProviders: pluginRegisteredProvidersSchema,
  error: z.string().optional(),
});
export type PluginInfo = z.infer<typeof pluginInfoSchema>;

export const pluginListResponseSchema = z.object({
  pluginsDir: z.string(),
  safeMode: z.boolean(),
  plugins: z.array(pluginInfoSchema),
});
export type PluginListResponse = z.infer<typeof pluginListResponseSchema>;

export const pluginMutationResponseSchema = pluginListResponseSchema.extend({
  providerCatalog: providerCatalogSchema,
});
export type PluginMutationResponse = z.infer<typeof pluginMutationResponseSchema>;

export const pluginActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reload_all") }),
  z.object({ action: z.literal("reload"), pluginId: pluginIdSchema }),
  z.object({ action: z.literal("set_enabled"), pluginId: pluginIdSchema, enabled: z.boolean() }),
  z.object({
    action: z.literal("uninstall"),
    pluginId: pluginIdSchema,
    purgeSettings: z.boolean().optional(),
  }),
  z.object({ action: z.literal("open_dir") }),
]);
export type PluginAction = z.infer<typeof pluginActionSchema>;
