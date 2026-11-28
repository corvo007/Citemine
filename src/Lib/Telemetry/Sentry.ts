import * as Sentry from "@sentry/node";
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

/** The browser's envelopes, forwarded only when they carry this build's own DSN (403 otherwise). */
export function forwardSentryEnvelope(request: Request, dsn: string): Promise<Response> {
  return Sentry.handleTunnelRequest(request, { allowedDsns: [dsn] });
}
