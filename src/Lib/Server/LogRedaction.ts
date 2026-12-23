/**
 * Redaction for log text that leaves local disk (viewer, diagnostics file, telemetry).
 * Configured secrets are replaced by literal value (and URL-encoded form); a small set of
 * patterns catches common credentials not held in settings.
 */

const ANSI_ESCAPE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;

/** Shorter values would match ordinary words; real keys and tokens are longer. */
const MIN_SECRET_LENGTH = 6;

const BEARER_HEADER = /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const BASIC_HEADER = /(authorization["']?\s*[:=]\s*["']?Basic\s+)[A-Za-z0-9+/=]{8,}/gi;
const URL_USERINFO = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@"'`<>]+:[^\s/@"'`<>]+@/gi;
const PREFIXED_API_KEY =
  /\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g;
const URL_QUERY_KEY_PARAM =
  /([?&](?:key|api[_-]?key|secret(?:[_-]?key)?|access[_-]?token|token|password)=)([^&#\s"'`<>\\]+)/gi;

/** Strip ANSI escape sequences before parsing or redacting. */
export function stripAnsi(input: string): string {
  return input.replace(ANSI_ESCAPE, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type LogRedactor = (input: string) => string;

/** A redactor that replaces each of `secrets` (and its URL-encoded form), then applies common credential patterns. */
export function createLogRedactor(secrets: readonly string[]): LogRedactor {
  const variants = [
    ...new Set(
      secrets.flatMap((secret) => {
        const value = secret.trim();
        return value.length >= MIN_SECRET_LENGTH ? [value, encodeURIComponent(value)] : [];
      }),
    ),
  ].sort((a, b) => b.length - a.length);
  const byValue = variants.length > 0 ? new RegExp(variants.map(escapeRegExp).join("|"), "g") : null;
  return (input) => {
    const clean = stripAnsi(input);
    const valuesRemoved = byValue != null ? clean.replace(byValue, "<redacted>") : clean;
    return valuesRemoved
      .replace(BEARER_HEADER, "Bearer <redacted>")
      .replace(BASIC_HEADER, "$1<redacted>")
      .replace(URL_USERINFO, "$1<redacted>@")
      .replace(PREFIXED_API_KEY, "<redacted-key>")
      .replace(URL_QUERY_KEY_PARAM, "$1<redacted>");
  };
}
