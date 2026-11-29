import type { Breadcrumb, ErrorEvent } from "@sentry/browser";

/**
 * The page's crash reports with credentials taken out, as the daemon does for its own
 * (src/Lib/Telemetry/Scrub.ts, which also cleans these again in the tunnel). The page does not know the
 * configured keys, so it matches the common key formats and credential fields; everything else is kept.
 */

const KEYS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bhf_[A-Za-z0-9]{20,}\b/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /([?&](?:key|api[_-]?key|token|access[_-]?token|secret)=)[^&#\s"'`<>]+/gi,
  /([a-z][a-z0-9+.-]*:\/\/)[^\s/@"'`<>]+:[^\s/@"'`<>]+@/gi,
];

const CREDENTIAL_KEY =
  /^(?:api[_-]?key|apikey|token|bbt[_-]?token|secret(?:[_-]?key)?|password|authorization|auth[_-]?token|access[_-]?token|cookie)$/i;

export function scrubPageText(text: string): string {
  let clean = text;
  for (const pattern of KEYS) {
    clean = clean.replace(pattern, (match, prefix: unknown) =>
      typeof prefix === "string" ? `${prefix}<redacted>` : "<redacted>",
    );
  }
  return clean;
}

function scrubRecord(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) out[key] = scrubUnknown(value, key);
  return out;
}

function scrubUnknown(value: unknown, key: string): unknown {
  if (typeof value === "string")
    return CREDENTIAL_KEY.test(key) && value.length > 0 ? "<redacted>" : scrubPageText(value);
  if (Array.isArray(value)) return value.map((item) => scrubUnknown(item, ""));
  if (value != null && typeof value === "object") return scrubRecord(Object.fromEntries(Object.entries(value)));
  return value;
}

function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  return {
    ...crumb,
    ...(crumb.message != null && { message: scrubPageText(crumb.message) }),
    ...(crumb.data != null && { data: scrubRecord(crumb.data) }),
  };
}

export function scrubPageEvent(event: ErrorEvent): ErrorEvent {
  return {
    ...event,
    ...(event.message != null && { message: scrubPageText(event.message) }),
    ...(event.exception?.values != null && {
      exception: {
        ...event.exception,
        values: event.exception.values.map((value) => ({
          ...value,
          ...(value.value != null && { value: scrubPageText(value.value) }),
        })),
      },
    }),
    ...(event.breadcrumbs != null && { breadcrumbs: event.breadcrumbs.map(scrubBreadcrumb) }),
    ...(event.extra != null && { extra: scrubRecord(event.extra) }),
    ...(event.request?.headers != null && {
      request: {
        ...event.request,
        headers: Object.fromEntries(
          Object.entries(event.request.headers).map(([name, value]) => [
            name,
            CREDENTIAL_KEY.test(name) ? "<redacted>" : scrubPageText(value),
          ]),
        ),
      },
    }),
  };
}
