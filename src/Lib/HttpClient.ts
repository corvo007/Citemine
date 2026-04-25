/**
 * Shared HTTP client — singleton Impit instance for all external API calls.
 *
 * Replaces native fetch() with connection pooling, cookie jar, and proxy support.
 * Does NOT use TLS fingerprinting (Chrome fingerprint triggers stricter CF checks
 * on publisher sites — verified 2026-03-26).
 *
 * **User-Agent strategy** (3-tier, applied automatically by host):
 *   1. Domain-pinned UA (e.g. MDPI prefers `curl/X` over browser UA — they
 *      reverse-whitelist crawlers, treating browser UA as suspicious).
 *   2. Polite UA `citemine/1.0 (... mailto:<contactEmail>)` — default. CrossRef,
 *      OpenAlex, and Unpaywall promote requests with `mailto:` to the polite
 *      pool (higher rate limits + email warning before bans).
 *   3. Caller-supplied `User-Agent` header wins over both — the only path used
 *      to opt into a browser UA (HtmlExtractor scraping landing pages).
 *
 * Usage: import { http } from "@/Lib/HttpClient";
 *        const res = await http.fetch(url, { timeout: 10_000 });
 */

import { Impit } from "impit";
import { CookieJar } from "tough-cookie";

const jar = new CookieJar();

// ─── Contact email (setter-injected to avoid Lib → Services dependency) ───

let _contactEmail = "";

/** Called once by Daemon.startServer after settings load, and by saveRetrieval on update. */
export function setContactEmail(email: string | null | undefined): void {
  _contactEmail = email != null && email.length > 0 ? email : "";
}

// ─── UA selection ───

const CURL_UA = "curl/8.4.0";

/** Hosts where a browser-style UA underperforms vs `curl/X`. Anchored regex
 * covers subdomains without accidentally matching `mdpi.evil.com`. */
const UA_BY_DOMAIN: ReadonlyArray<readonly [RegExp, string]> = [[/(^|\.)mdpi(-res)?\.com$/i, CURL_UA]];

function defaultPoliteUserAgent(): string {
  return _contactEmail.length > 0
    ? `citemine/1.0 (+https://github.com/corvo007/citemine; mailto:${_contactEmail})`
    : "citemine/1.0";
}

/** Pick the appropriate User-Agent for a target URL. Exposed for tests / debug. */
export function selectUserAgent(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    /* malformed URL — fall through to default */
  }
  for (const [re, ua] of UA_BY_DOMAIN) {
    if (re.test(host)) return ua;
  }
  return defaultPoliteUserAgent();
}

// ─── Impit wrapper ───

const _impit = new Impit({
  timeout: 15_000,
  cookieJar: jar,
});

type FetchOpts = NonNullable<Parameters<Impit["fetch"]>[1]>;

/** Normalize opts.headers to a plain Record — handles Headers objects, arrays, and plain objects. */
function toHeaderRecord(raw: FetchOpts["headers"]): Record<string, string> {
  if (raw == null) return {};
  if (raw instanceof Headers) return Object.fromEntries(raw.entries());
  if (Array.isArray(raw)) return Object.fromEntries(raw);
  return raw as Record<string, string>;
}

/** Shared HTTP client with connection pooling + cookie persistence + auto UA. */
export const http = {
  fetch(url: string, opts: FetchOpts = {}): ReturnType<Impit["fetch"]> {
    const userHeaders = toHeaderRecord(opts.headers);
    const headers: Record<string, string> = {
      "User-Agent": selectUserAgent(url),
      ...userHeaders,
    };
    return _impit.fetch(url, { ...opts, headers });
  },
};
