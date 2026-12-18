import { z } from "zod";

/**
 * Telemetry: usage events (Mixpanel), crash reports with breadcrumbs and logs (Sentry), and run files
 * (each finished search, Deep Research run or follow-up as a gzipped JSON file, to the run collector).
 * Credentials are removed before sending (Lib/Telemetry/Scrub.ts).
 */

/** `<telemetryDir>/telemetry.json`: this installation's preference and identity, fixed outside the data directory. */
export const telemetryStateSchema = z.object({
  /** Random, created on first start; never derived from the machine or the user. */
  installId: z.string().uuid().nullable().default(null),
  enabled: z.boolean().default(true),
  /** The last supervisor-recorded crash already reported, so a crash is sent once. */
  reportedExitAt: z.iso.datetime().nullable().default(null),
});
export type TelemetryState = z.infer<typeof telemetryStateSchema>;

/** GET /api/telemetry */
export const telemetryStatusSchema = z.object({
  /** The user's choice for usage telemetry (About page, `citemine telemetry`). */
  enabled: z.boolean(),
  /** An environment variable turns usage telemetry off whatever the choice: CITEMINE_TELEMETRY_DISABLED or CI. */
  disabledByEnv: z.string().nullable(),
  /** This build carries usage telemetry keys (official releases); a self-built copy has none and sends nothing. */
  configured: z.boolean(),
  /** Usage events and run files are being sent: enabled, not disabled by the environment, keys present. */
  active: z.boolean(),
  /** For the page's own crash reporter, which sends through the daemon (/api/telemetry/sentry). Independent of usage telemetry; null unless a Sentry DSN is present and not in CI. */
  sentry: z
    .object({
      dsn: z.string().min(1),
      release: z.string().min(1),
      environment: z.string().min(1),
      installId: z.string().min(1),
      sessionId: z.string().min(1),
    })
    .nullable(),
});
export type TelemetryStatus = z.infer<typeof telemetryStatusSchema>;

/** Where a request to the daemon came from, sent by each client as X-CiteMine-Client. */
export const clientKindSchema = z.enum(["web", "desktop", "cli", "mcp", "other"]);
export type ClientKind = z.infer<typeof clientKindSchema>;

/**
 * A property value Mixpanel stores: strings up to 255 bytes, numbers, booleans, null, and lists of those
 * (8 KB per list). Longer text is cut by the sender; objects are not allowed, so every event is flat.
 */
const scalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const eventPropertiesSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  z.union([scalarSchema, z.array(scalarSchema)]),
);
export type EventProperties = z.infer<typeof eventPropertiesSchema>;

/** Event names: object_action in snake_case. */
export const eventNameSchema = z.string().regex(/^[a-z][a-z0-9_]{2,63}$/);

/** An event from the page (navigation, clicks, exports, page errors): its own properties plus the page's. */
export const clientEventSchema = z.object({
  event: eventNameSchema,
  properties: eventPropertiesSchema,
});
export type ClientEvent = z.infer<typeof clientEventSchema>;

/** POST /api/telemetry */
export const telemetryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set"), enabled: z.boolean() }).strict(),
  /** Page events, batched by the page. */
  z.object({ action: z.literal("track"), events: z.array(clientEventSchema).min(1).max(100) }).strict(),
]);
export type TelemetryAction = z.infer<typeof telemetryActionSchema>;

/** A run file: what one search, Deep Research run or follow-up did, read back from its stored rows. */
export const runKindSchema = z.enum(["query", "follow_up", "feedback"]);
export type RunKind = z.infer<typeof runKindSchema>;

/** docext's getSystemInfo, as the extraction thread sends it to the main thread. */
export const localSystemInfoSchema = z.object({
  cpu: z.record(z.string(), z.union([z.number(), z.boolean()])),
  gpus: z.array(
    z.object({
      name: z.string(),
      vendor: z.string(),
      vendorId: z.number(),
      deviceId: z.number(),
      type: z.enum(["gpu", "npu"]),
    }),
  ),
  layoutBackend: z.string().nullable(),
  layoutFallbackReason: z.string().nullable(),
  tableBackend: z.string().nullable(),
  tableFallbackReason: z.string().nullable(),
  ortVersion: z.string().nullable(),
});
export type LocalSystemInfo = z.infer<typeof localSystemInfoSchema>;
