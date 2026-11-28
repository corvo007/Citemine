import { z } from "zod";

/**
 * Telemetry: anonymous usage events (Mixpanel) and crash reports (Sentry). Every property an event can
 * carry is declared here as an enum, number or boolean, so a query, title, path or key cannot reach an
 * event by accident: free text has no field to go in. The public list of events is in the user docs
 * (website/content/docs/*\/telemetry.mdx); keep the two in step.
 */

/** `<dataDir>/telemetry.json`: this installation's consent and identity, kept apart from settings presets. */
export const telemetryStateSchema = z.object({
  /** Random, created when the notice is first shown; never derived from the machine or the user. */
  installId: z.string().uuid().nullable().default(null),
  noticeShownAt: z.iso.datetime().nullable().default(null),
  enabled: z.boolean().default(true),
  /** The last supervisor-recorded crash already reported, so a crash is sent once. */
  reportedExitAt: z.iso.datetime().nullable().default(null),
});
export type TelemetryState = z.infer<typeof telemetryStateSchema>;

/** GET /api/telemetry */
export const telemetryStatusSchema = z.object({
  /** The user's choice (About page, `citemine telemetry`). */
  enabled: z.boolean(),
  /** An environment variable turns telemetry off whatever the choice: DO_NOT_TRACK, CITEMINE_TELEMETRY_DISABLED or CI. */
  disabledByEnv: z.string().nullable(),
  noticeShown: z.boolean(),
  /** This build carries telemetry keys (official releases); a self-built copy has none and sends nothing. */
  configured: z.boolean(),
  /** Events and reports are being sent: enabled, not disabled by the environment, notice shown, keys present. */
  active: z.boolean(),
  /** For the page's own crash reporter, which sends through the daemon (/api/telemetry/sentry). Null unless active. */
  sentry: z.object({ dsn: z.string().min(1), release: z.string().min(1), environment: z.string().min(1) }).nullable(),
});
export type TelemetryStatus = z.infer<typeof telemetryStatusSchema>;

/** Where a request to the daemon came from, sent by each client as X-CiteMine-Client. */
export const clientKindSchema = z.enum(["web", "desktop", "cli", "mcp", "other"]);
export type ClientKind = z.infer<typeof clientKindSchema>;

/** Events the page reports: what happens only in the browser (copying and Word export never reach the daemon). */
export const clientEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("export_completed"),
    properties: z
      .object({
        format: z.enum(["word", "copy"]),
        surface: z.enum(["answer", "report", "follow_up"]),
        client: z.enum(["web", "desktop"]),
      })
      .strict(),
  }),
]);
export type ClientEvent = z.infer<typeof clientEventSchema>;

/** POST /api/telemetry */
export const telemetryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set"), enabled: z.boolean() }),
  /** The notice was shown to the user (banner, CLI or MCP stderr). */
  z.object({ action: z.literal("acknowledge") }),
  z.object({ action: z.literal("track"), payload: clientEventSchema }),
]);
export type TelemetryAction = z.infer<typeof telemetryActionSchema>;

/** A registry name (provider, database source): lowercase identifiers only, never user text. */
const nameSchema = z.string().regex(/^[a-z0-9_]{1,40}$/);
/** An ApiError code (AUTH_ERROR, PROVIDER_ERROR, …) or an ErrorClassifier category. */
const errorKindSchema = z.string().regex(/^[A-Za-z0-9_]{1,40}$/);
const countSchema = z.number().int().nonnegative();
const outcomeSchema = z.enum(["ok", "error", "cancelled"]);

/** Events the daemon sends. */
export const serverEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("app_started"),
    properties: z
      .object({
        library_count: countSchema,
        paper_count_bucket: z.enum(["0", "1-10", "11-100", "101-1000", "1000+"]),
        llm_provider_types: z.array(z.enum(["openai", "anthropic", "gemini"])),
        embedding_provider: nameSchema,
        reranker_provider: nameSchema,
        ocr_providers: z.array(nameSchema),
        search_providers: z.array(nameSchema),
        zotero_configured: z.boolean(),
        remote_access: z.boolean(),
        locale: z.string().regex(/^[A-Za-z-]{2,20}$/),
      })
      .strict(),
  }),
  z.object({
    event: z.literal("daemon_stopped"),
    properties: z.object({ uptime_s: countSchema, delivery_failures: countSchema }).strict(),
  }),
  z.object({
    event: z.literal("query_completed"),
    properties: z
      .object({
        mode: z.enum(["local", "online", "hybrid", "deep_research"]),
        trigger: z.enum(["new", "regenerate", "resume"]),
        outcome: outcomeSchema,
        error_kind: errorKindSchema.nullable(),
        duration_ms: countSchema,
        list_only: z.boolean(),
        scope_all: z.boolean(),
        preference: z.enum(["balanced", "classic", "recent"]),
        mention_count: countSchema,
        evidence_count: countSchema,
        cost_usd: z.number().nonnegative().nullable(),
      })
      .strict(),
  }),
  z.object({
    event: z.literal("follow_up_completed"),
    properties: z
      .object({ outcome: outcomeSchema, error_kind: errorKindSchema.nullable(), duration_ms: countSchema })
      .strict(),
  }),
  z.object({
    event: z.literal("papers_ingested"),
    properties: z
      .object({
        source: z.enum(["upload", "zotero_import", "zotero_sync"]),
        outcome: outcomeSchema,
        error_kind: errorKindSchema.nullable(),
        duration_ms: countSchema,
        total: countSchema,
        ingested: countSchema,
        failed: countSchema,
      })
      .strict(),
  }),
  /** Provider attempts since the last report, one event per stage and provider. */
  z.object({
    event: z.literal("provider_attempts"),
    properties: z
      .object({
        stage: z.enum(["search", "pdf_source", "download", "full_text", "database"]),
        provider: nameSchema,
        ok: countSchema,
        failed: countSchema,
        failure_kinds: z.array(errorKindSchema),
        total_ms: countSchema,
      })
      .strict(),
  }),
  /** API requests since the last report, one event per client and route pattern (never a concrete path). */
  z.object({
    event: z.literal("api_requests"),
    properties: z
      .object({
        client: clientKindSchema,
        route: z.string().regex(/^(GET|POST) \/[A-Za-z0-9/:_*-]{0,120}$/),
        count: countSchema,
        errors: countSchema,
      })
      .strict(),
  }),
  clientEventSchema.options[0],
]);
export type ServerEvent = z.infer<typeof serverEventSchema>;
export type TelemetryEventName = ServerEvent["event"];
export type TelemetryEventProperties<E extends TelemetryEventName> = Extract<ServerEvent, { event: E }>["properties"];
