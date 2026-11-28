import { createRedactor, credentialRules, type Rules } from "@visulima/redact";

/**
 * Redaction for log text that leaves local disk (viewer, diagnostics file). The configured secrets
 * are replaced by value, so a credential is caught whatever field or header carries it; the patterns
 * below are the fallback for credentials the settings do not hold.
 */

const ANSI_ESCAPE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;

/** Shorter values would match ordinary words; real keys, tokens and emails are longer. */
const MIN_SECRET_LENGTH = 6;

// Drop bare 32/40-char alnum/hex patterns that match S2 paper IDs, git SHAs, or paths,
// and drop narrower Bearer/basic_auth patterns replaced by fuller rules below.
const BASE_CREDENTIAL_RULES: Rules = credentialRules.filter((rule) => {
  if (typeof rule !== "object" || rule == null) return true;
  if (rule.key === "apikey" || rule.key === "awskey" || rule.key === "crypto" || rule.key === "basic_auth") {
    return false;
  }
  if (rule.key === "token" && rule.pattern != null && String(rule.pattern).includes("Bearer")) {
    return false;
  }
  return true;
});

const CREDENTIAL_NAME = String.raw`[A-Za-z0-9_-]*?(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|secret(?:[_-]?key)?)`;

const PATTERN_RULES: Rules = [
  ...BASE_CREDENTIAL_RULES,
  // Bearer tokens (including trailing Base64 '=' padding).
  {
    deep: true,
    key: "bearer_header",
    pattern: /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i,
    replacement: "Bearer <redacted>",
  },
  // Basic credentials only as an Authorization value, so prose such as "basic research" is kept.
  {
    deep: true,
    key: "basic_header",
    pattern: /authorization["']?\s*[:=]\s*["']?Basic\s+[A-Za-z0-9+/=]{8,}/i,
    replacement: (value) => String(value).replace(/(Basic\s+).+$/i, "$1<redacted>"),
  },
  // Credentials embedded in any URL, proxies included: scheme://user:pass@host
  {
    deep: true,
    key: "url_userinfo",
    pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s/@"'`<>]+:[^\s/@"'`<>]+@/i,
    replacement: (value) => String(value).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@]+@$/i, "$1<redacted>@"),
  },
  // Known API key prefixes (OpenAI/SiliconFlow/Anthropic, Google, GitHub, HuggingFace, GitLab, Slack).
  {
    deep: true,
    key: "prefixed_api_key",
    pattern:
      /\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/,
    replacement: "<redacted-key>",
  },
  // key=value, key: value and "key":"value" (JSON inside a message); booleans, null and numbers are kept.
  {
    deep: true,
    key: "inline_secret_kv",
    pattern: new RegExp(
      String.raw`\b${CREDENTIAL_NAME}["']?\s*[:=]\s*["']?(?!(?:true|false|null|undefined|none|empty|\d+(?:\.\d+)?)\b)[^\s"',;&}\]]{8,}`,
      "i",
    ),
    replacement: (value) => String(value).replace(/([:=]\s*["']?).+$/, "$1<redacted>"),
  },
  // token=... (also AUTH_TOKEN=...) only when the value looks credential-like (digits/symbols or >= 20 chars),
  // avoiding false positives on prose like "token: unexpected_eof".
  {
    deep: true,
    key: "inline_token_kv",
    pattern:
      /\b[A-Za-z0-9_-]*?token["']?\s*[:=]\s*["']?(?=[A-Za-z0-9._~+/=-]*(?:\d|[+/=._-]{2}|[A-Za-z0-9]{20}))[^\s"',;&}\]]{10,}/i,
    replacement: (value) => String(value).replace(/([:=]\s*["']?).+$/, "$1<redacted>"),
  },
];

const scrubPatterns = createRedactor(PATTERN_RULES);

// The redactor parses a full URL itself and applies only its own key rules to the query, so
// credential parameters get their own pass.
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

/** A redactor that replaces each of `secrets` (and its URL-encoded form), then applies the patterns. */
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
    return scrubPatterns(valuesRemoved).replace(URL_QUERY_KEY_PARAM, "$1<redacted>");
  };
}
