import * as Sentry from "@sentry/node";
import { parseEnvelope, serializeEnvelope, type Envelope } from "@sentry/core";
import { z } from "zod";
import { scrubAttributes, scrubEvent, redactor } from "@/Lib/Telemetry/Scrub";

/**
 * Crash reports to Sentry, with what explains them: the stack's source lines, the breadcrumbs the daemon's log wrote before the error (every pipeline step, provider attempt and
 * warning, fed in by Lib/Telemetry/LogBridge.ts), and Sentry Logs for warnings and errors. Only
 * credentials are removed (`scrubEvent`). No tracing.
 */

export interface SentryInitOptions {
  dsn: string;
  release: string;
  environment: string;
  /** Print the cleaned event to stderr instead of sending it (CITEMINE_TELEMETRY_DEBUG). */
  debug: boolean;
  tags: Record<string, string>;
  user: { id: string };
}

let active = false;

/** Breadcrumbs kept per event: enough to see a quick search or a DR round from its start. */
const MAX_BREADCRUMBS = 200;

export function initSentry(options: SentryInitOptions): void {
  Sentry.init({
    // Debug mode needs a syntactically valid DSN for the SDK to build events; nothing is sent.
    dsn: options.dsn.length > 0 ? options.dsn : "https://public@debug.invalid/0",
    release: options.release,
    environment: options.environment,
    maxBreadcrumbs: MAX_BREADCRUMBS,
    defaultIntegrations: false,
    // Library auto-instrumentation is for tracing, which is not used; in a bundle it cannot load anyway.
    enableRuntimeChannelInjection: false,
    // Uncaught exceptions and unhandled rejections are captured by the daemon's own process handlers
    // (Server.ts), which own the exit: they report, flush, then exit. No local variables: a failing
    // writer's would carry its prose and prompt, which leave only with feedback.
    integrations: [
      Sentry.linkedErrorsIntegration({ limit: 10 }),
      Sentry.dedupeIntegration(),
      Sentry.nodeContextIntegration(),
      Sentry.contextLinesIntegration({ frameContextLines: 7 }),
      Sentry.extraErrorDataIntegration({ depth: 5 }),
      Sentry.zodErrorsIntegration(),
      Sentry.childProcessIntegration({ includeChildProcessArgs: true }),
      Sentry.workerThreadsIntegration(),
      Sentry.modulesIntegration(),
    ],
    dataCollection: {
      userInfo: true,
      cookies: false,
      httpHeaders: true,
      httpBodies: ["incomingRequest"],
      urlQueryParams: true,
      genAI: { inputs: true, outputs: true },
      mcp: { inputs: true, outputs: true },
      databaseQueryData: true,
      frameContextLines: 7,
    },
    // Sentry Logs are on by default in v11; the daemon's warnings and errors reach them through LogBridge
    // (in debug mode they are only in the daemon's own log).
    beforeSendLog: (log) =>
      options.debug
        ? null
        : {
            ...log,
            message: redactor()(String(log.message)),
            ...(log.attributes != null && { attributes: scrubAttributes(log.attributes) }),
          },
    beforeSend: (event) => {
      const clean = scrubEvent(event);
      if (options.debug) {
        process.stderr.write(`[telemetry] crash report ${JSON.stringify(clean)}\n`);
        return null;
      }
      return clean;
    },
    initialScope: { tags: options.tags, user: options.user },
  });
  active = true;
}

export function isSentryActive(): boolean {
  return active;
}

export interface CaptureContext {
  tags?: Record<string, string>;
  fingerprint?: string[];
  level?: "error" | "fatal" | "warning";
  /** Named blocks shown on the event (the run, the provider, the request), as Sentry contexts. */
  contexts?: Record<string, Record<string, unknown>>;
  /** Files attached to the event (a log tail, a paper list); text is cleaned like the event. */
  attachments?: Array<{ filename: string; data: string | Uint8Array; contentType?: string }>;
}

export function sentryCapture(error: unknown, context: CaptureContext = {}): string | undefined {
  if (!active) return undefined;
  return Sentry.withScope((scope) => {
    if (context.tags != null) scope.setTags(context.tags);
    if (context.fingerprint != null) scope.setFingerprint(context.fingerprint);
    if (context.level != null) scope.setLevel(context.level);
    for (const [name, value] of Object.entries(context.contexts ?? {})) scope.setContext(name, value);
    // Attachments are added after beforeSend, which never sees them: cleaned here, the one place they enter.
    const redact = redactor();
    for (const attachment of context.attachments ?? []) {
      scope.addAttachment(
        typeof attachment.data === "string" ? { ...attachment, data: redact(attachment.data) } : attachment,
      );
    }
    return Sentry.captureException(error);
  });
}

/** Tags and a context every later report carries (the machine and what it runs on). */
export function sentrySetScope(tags: Record<string, string>, contexts: Record<string, Record<string, unknown>>): void {
  if (!active) return;
  Sentry.setTags(tags);
  for (const [name, value] of Object.entries(contexts)) Sentry.setContext(name, value);
}

export function sentryBreadcrumb(crumb: Sentry.Breadcrumb): void {
  if (active) Sentry.addBreadcrumb(crumb);
}

export function sentryLog(
  level: "warn" | "error" | "fatal",
  message: string,
  attributes: Record<string, unknown>,
): void {
  if (!active) return;
  Sentry.logger[level](message, attributes);
}

/** The daemon is stopping: what is buffered is sent first. */
export async function closeSentry(timeoutMs: number): Promise<void> {
  if (!active) return;
  active = false;
  await Sentry.close(timeoutMs);
}

/**
 * Telemetry was turned off: stop now and send nothing more, the buffered Sentry Logs included. close()
 * flushes before it disables the client, so the client is disabled first: a disabled client sends no
 * envelope.
 */
export async function discardSentry(): Promise<void> {
  if (!active) return;
  active = false;
  const client = Sentry.getClient();
  if (client != null) client.getOptions().enabled = false;
  await Sentry.close(0);
}

export async function flushSentry(timeoutMs: number): Promise<void> {
  if (active) await Sentry.flush(timeoutMs);
}

/** Envelopes the page sends; a larger body is not a crash report. */
const MAX_PAGE_ENVELOPE_BYTES = 4 * 1024 * 1024;

/** Item payloads the tunnel cleans before forwarding; attachments and replays pass as sent. */
const eventPayloadSchema = z.looseObject({ event_id: z.string().optional() });

/**
 * The browser's envelopes, forwarded only when they carry this build's own DSN (403 otherwise), each
 * event item cleaned like the daemon's own: the page's cleaning is not relied on.
 */
export async function forwardSentryEnvelope(request: Request, dsn: string): Promise<Response> {
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength === 0 || raw.byteLength > MAX_PAGE_ENVELOPE_BYTES) {
    return new Response("Invalid envelope", { status: 400 });
  }
  let parsed: Envelope;
  try {
    parsed = parseEnvelope(raw);
  } catch {
    // Not an envelope (top-level HTTP handler answering the caller, allowed by the error rules).
    return new Response("Invalid envelope", { status: 400 });
  }
  // Each event payload is replaced by its cleaned copy in place; the envelope's other items pass as sent.
  for (const item of parsed[1]) {
    if (item[0].type !== "event") continue;
    const event = eventPayloadSchema.safeParse(item[1]);
    if (event.success) item[1] = scrubEvent({ ...event.data, type: undefined });
  }
  const serialized = serializeEnvelope(parsed);
  const body = typeof serialized === "string" ? new TextEncoder().encode(serialized) : Uint8Array.from(serialized);
  const forwarded = new Request(request.url, {
    method: "POST",
    headers: { "content-type": "application/x-sentry-envelope", "content-length": String(body.byteLength) },
    body,
  });
  return Sentry.handleTunnelRequest(forwarded, { allowedDsns: [dsn] });
}
