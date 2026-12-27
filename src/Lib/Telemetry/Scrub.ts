import type { Breadcrumb, ErrorEvent } from "@sentry/node";
import { z } from "zod";
import { createLogRedactor, type LogRedactor } from "@/Lib/Server/LogRedaction";
import { redactHomeDir } from "@/Lib/Telemetry/Sanitize";

/**
 * What is taken out of telemetry and crash reports:
 * - Credentials (API keys, Bearer/auth tokens, Zotero token, passwords, URL credentials).
 * - For Sentry (`scrubSentryText`): additionally replaces the home-directory username with `~` while
 *   keeping the remaining path verbatim so non-ASCII and long-path failures stay diagnosable.
 */

let secretsProvider: () => readonly string[] = () => [];

/**
 * The configured credentials, read when something is cleaned (the settings can change). Set by the daemon
 * after the database opens; before that only the patterns apply.
 */
export function setScrubSecrets(provider: () => readonly string[]): void {
  secretsProvider = provider;
  dirty = true;
}

/** Invalidate the cached secret redactor after settings are saved or reset. */
export function invalidateScrubCache(): void {
  dirty = true;
}

/** Redactions by configured value, cached: settings are read once per change, not per log line. */
let cached: { key: string; redact: LogRedactor } | null = null;
let dirty = true;
let unreadableSince: number | null = null;

export function redactor(): LogRedactor {
  if (cached != null && !dirty) return cached.redact;
  let secrets: readonly string[] = [];
  let readFailed = false;
  try {
    secrets = secretsProvider();
    unreadableSince = null;
  } catch (err) {
    readFailed = true;
    // The database is closing (a crash at shutdown): the patterns alone still apply. Written to stderr,
    // not the logger, which feeds this module (Logger → LogBridge → Sentry → Scrub).
    if (unreadableSince == null) {
      unreadableSince = Date.now();
      process.stderr.write(
        `Telemetry: configured credentials unreadable, redacting by patterns only (${String(err)})\n`,
      );
    }
  }
  if (readFailed) {
    // Keep the last known configured-secret redactor rather than downgrading to pattern-only.
    cached ??= { key: "", redact: createLogRedactor([]) };
    return cached.redact;
  }
  const key = secrets.join("\u0000");
  if (cached?.key !== key) cached = { key, redact: createLogRedactor(secrets) };
  dirty = false;
  return cached.redact;
}

/** A JSON value: what telemetry carries in run files. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export const jsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonSchema), z.record(z.string(), jsonSchema)]),
);

/** Any value as JSON (dates as strings, undefined fields dropped), parsed so nothing unchecked is kept. */
export function toJson(value: unknown): Json {
  return jsonSchema.parse(JSON.parse(JSON.stringify(value ?? null)));
}

/** Every string in a JSON value cleaned; a field that names a credential loses its value whatever it looks like. */
export function scrubJson(value: Json, redact: LogRedactor = redactor(), key = ""): Json {
  if (typeof value === "string") return CREDENTIAL_KEY.test(key) && value.length > 0 ? "<redacted>" : redact(value);
  if (Array.isArray(value)) return value.map((item) => scrubJson(item, redact));
  if (value != null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, item]) => [k, scrubJson(item, redact, k)]));
  }
  return value;
}

/** Clean a text value leaving for Sentry: credentials out and home-directory username replaced with `~`. */
export function scrubSentryText(input: string, redact: LogRedactor = redactor()): string {
  return redactHomeDir(redact(input));
}

/** Sentry's loosely typed records (`{ [key: string]: unknown }`): strings cleaned, other values kept. */
function scrubRecord(record: Record<string, unknown>, redact: LogRedactor): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record)) out[key] = scrubUnknown(item, redact, key);
  return out;
}

function scrubUnknown(value: unknown, redact: LogRedactor, key: string): unknown {
  if (typeof value === "string")
    return CREDENTIAL_KEY.test(key) && value.length > 0 ? "<redacted>" : scrubSentryText(value, redact);
  if (Array.isArray(value)) return value.map((item) => scrubUnknown(item, redact, ""));
  if (value != null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, item] of Object.entries(value)) out[k] = scrubUnknown(item, redact, k);
    return out;
  }
  return value;
}

/** Field names whose value is a credential whatever it looks like (settings, request headers). */
export const CREDENTIAL_KEY =
  /^(?:api[_-]?key|apikey|token|bbt[_-]?token|secret(?:[_-]?key)?|password|proxy[_-]?url|proxy[_-]?password|authorization|auth[_-]?token|access[_-]?token|refresh[_-]?token|cookie|set-cookie)$/i;

/** A Sentry Log's attributes: strings cleaned, credential fields emptied. */
export function scrubAttributes(
  attributes: Record<string, unknown>,
  redact: LogRedactor = redactor(),
): Record<string, unknown> {
  return scrubRecord(attributes, redact);
}

function scrubBreadcrumb(crumb: Breadcrumb, redact: LogRedactor): Breadcrumb {
  return {
    ...crumb,
    ...(crumb.message != null && { message: scrubSentryText(crumb.message, redact) }),
    ...(crumb.data != null && { data: scrubRecord(crumb.data, redact) }),
  };
}

/** Sentry `beforeSend`: credentials out and home usernames replaced with `~`. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const redact = redactor();
  return {
    ...event,
    ...(event.message != null && { message: scrubSentryText(event.message, redact) }),
    ...(event.logentry != null && {
      logentry: {
        ...event.logentry,
        ...(event.logentry.message != null && { message: scrubSentryText(event.logentry.message, redact) }),
        ...(event.logentry.params != null && {
          params: event.logentry.params.map((p) => scrubUnknown(p, redact, "")),
        }),
      },
    }),
    ...(event.exception?.values != null && {
      exception: {
        ...event.exception,
        values: event.exception.values.map((value) => ({
          ...value,
          ...(value.value != null && { value: scrubSentryText(value.value, redact) }),
          ...(value.stacktrace?.frames != null && {
            stacktrace: {
              ...value.stacktrace,
              frames: value.stacktrace.frames.map((frame) => ({
                ...frame,
                ...(frame.filename != null && { filename: scrubSentryText(frame.filename, redact) }),
                ...(frame.abs_path != null && { abs_path: scrubSentryText(frame.abs_path, redact) }),
              })),
            },
          }),
        })),
      },
    }),
    ...(event.breadcrumbs != null && { breadcrumbs: event.breadcrumbs.map((b) => scrubBreadcrumb(b, redact)) }),
    ...(event.extra != null && { extra: scrubRecord(event.extra, redact) }),
    ...(event.contexts != null && {
      contexts: Object.fromEntries(
        Object.entries(event.contexts).map(([name, context]) => [
          name,
          context != null ? scrubRecord(context, redact) : context,
        ]),
      ),
    }),
    // Requests the daemon serves are its own API on 127.0.0.1; only their headers can carry a credential.
    ...(event.request?.headers != null && {
      request: { ...event.request, headers: scrubHeaders(event.request.headers, redact) },
    }),
  };
}

function scrubHeaders(headers: Record<string, string>, redact: LogRedactor): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      CREDENTIAL_KEY.test(name) ? "<redacted>" : scrubSentryText(value, redact),
    ]),
  );
}
