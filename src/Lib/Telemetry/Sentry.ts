import * as Sentry from "@sentry/node";
import { parseEnvelope, serializeEnvelope, type EventEnvelope, type EventItem } from "@sentry/core";
import { z } from "zod";
import { scrubEvent } from "@/Lib/Telemetry/Scrub";

/**
 * Crash reports to Sentry, errors only: no tracing, no breadcrumbs, no automatic instrumentation. Sentry
 * v11 collects request bodies, headers, MCP and LLM inputs and outputs, local variables and source lines
 * by default; every category is switched off here, and each event is cleaned by `scrubEvent`.
 */

export interface SentryInitOptions {
  dsn: string;
  release: string;
  environment: string;
  /** Print the cleaned event to stderr instead of sending it (CITEMINE_TELEMETRY_DEBUG). */
  debug: boolean;
  tags: Record<string, string>;
}

let active = false;

export function initSentry(options: SentryInitOptions): void {
  Sentry.init({
    // Debug mode needs a syntactically valid DSN for the SDK to build events; nothing is sent.
    dsn: options.dsn.length > 0 ? options.dsn : "https://public@debug.invalid/0",
    release: options.release,
    environment: options.environment,
    includeServerName: false,
    defaultIntegrations: false,
    // The channel hooks instrument libraries for tracing, which is not used; in a bundle they cannot load anyway.
    enableRuntimeChannelInjection: false,
    // Uncaught exceptions and unhandled rejections are captured by the daemon's own process handlers
    // (Server.ts), which own the exit: they report, flush, then exit.
    integrations: [Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration()],
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    sendClientReports: false,
    beforeBreadcrumb: () => null,
    beforeSend: (event) => {
      const clean = scrubEvent(event);
      if (options.debug) {
        process.stderr.write(`[telemetry] crash report ${JSON.stringify(clean)}\n`);
        return null;
      }
      return clean;
    },
    initialScope: { tags: options.tags },
  });
  active = true;
}

export function isSentryActive(): boolean {
  return active;
}

export function sentryCapture(
  error: unknown,
  context: { tags?: Record<string, string>; fingerprint?: string[]; level?: "error" | "fatal" } = {},
): void {
  if (!active) return;
  Sentry.withScope((scope) => {
    if (context.tags != null) scope.setTags(context.tags);
    if (context.fingerprint != null) scope.setFingerprint(context.fingerprint);
    if (context.level != null) scope.setLevel(context.level);
    Sentry.captureException(error);
  });
}

export async function closeSentry(timeoutMs: number): Promise<void> {
  if (!active) return;
  active = false;
  await Sentry.close(timeoutMs);
}

export async function flushSentry(timeoutMs: number): Promise<void> {
  if (active) await Sentry.flush(timeoutMs);
}

/** A page envelope is a crash report or two; a larger body is not one. */
const MAX_PAGE_ENVELOPE_BYTES = 1024 * 1024;

const frameSchema = z.object({
  filename: z.string().optional(),
  abs_path: z.string().optional(),
  function: z.string().optional(),
  lineno: z.number().optional(),
  colno: z.number().optional(),
  in_app: z.boolean().optional(),
});

/**
 * The fields of a page error event that are forwarded; anything else the page put in (request, user,
 * breadcrumbs, extra, contexts beyond the browser and OS) is dropped here.
 */
const pageEventSchema = z.object({
  event_id: z.string().optional(),
  timestamp: z.number().optional(),
  platform: z.string().optional(),
  level: z.enum(["fatal", "error", "warning", "log", "info", "debug"]).optional(),
  release: z.string().optional(),
  environment: z.string().optional(),
  message: z.string().optional(),
  tags: z.record(z.string(), z.string()).optional(),
  exception: z
    .object({
      values: z.array(
        z.object({
          type: z.string().optional(),
          value: z.string().optional(),
          mechanism: z.object({ type: z.string(), handled: z.boolean().optional() }).optional(),
          stacktrace: z.object({ frames: z.array(frameSchema).optional() }).optional(),
        }),
      ),
    })
    .optional(),
  sdk: z.object({ name: z.string(), version: z.string() }).optional(),
});

const envelopeHeaderSchema = z.object({
  event_id: z.string(),
  sent_at: z.string(),
  dsn: z.string(),
  sdk: z.object({ name: z.string(), version: z.string() }).optional(),
});

/**
 * The browser's envelopes, forwarded only when they carry this build's own DSN (403 otherwise). Only
 * error events pass, each cleaned here like the daemon's own: the page's scrubbing is not relied on.
 */
export async function forwardSentryEnvelope(request: Request, dsn: string): Promise<Response> {
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength === 0 || raw.byteLength > MAX_PAGE_ENVELOPE_BYTES) {
    return new Response("Invalid envelope", { status: 400 });
  }
  let parsed: ReturnType<typeof parseEnvelope>;
  try {
    parsed = parseEnvelope(raw);
  } catch {
    // Not an envelope (top-level HTTP handler answering the caller, allowed by the error rules).
    return new Response("Invalid envelope", { status: 400 });
  }
  const [headers, items] = parsed;
  const events: EventItem[] = items.flatMap(([itemHeaders, payload]): EventItem[] => {
    if (itemHeaders.type !== "event") return [];
    const event = pageEventSchema.safeParse(payload);
    return event.success ? [[{ type: "event" }, scrubEvent({ ...event.data, type: undefined })]] : [];
  });
  if (events.length === 0) return new Response(null, { status: 200 });
  // The DSN decides where the envelope goes (the tunnel checks it against this build's); the rest of the
  // header is rebuilt, so nothing else the page wrote travels with it.
  const header = envelopeHeaderSchema.safeParse(headers);
  if (!header.success) return new Response("Invalid envelope", { status: 400 });
  const envelope: EventEnvelope = [header.data, events];
  const serialized = serializeEnvelope(envelope);
  const body = typeof serialized === "string" ? new TextEncoder().encode(serialized) : Uint8Array.from(serialized);
  const forwarded = new Request(request.url, {
    method: "POST",
    headers: { "content-type": "application/x-sentry-envelope", "content-length": String(body.byteLength) },
    body,
  });
  return Sentry.handleTunnelRequest(forwarded, { allowedDsns: [dsn] });
}
