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
 *   3. Caller-supplied `User-Agent` header wins over both (e.g. Zotero and the
 *      S2 internal client).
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

type ImpitResponse = Awaited<ReturnType<Impit["fetch"]>>;

/**
 * impit rejects a stop that lands before the response with the signal's AbortError, but one that lands
 * while the body is read with a plain `Error("impit: Request was aborted through AbortSignal")`, which
 * every `name === "AbortError"` check takes for a failure. Body reads rethrow the same AbortError.
 * (`text()` reads through `bytes()`.)
 */
function abortAwareBody(res: ImpitResponse, signal: AbortSignal): ImpitResponse {
  const guard =
    <T>(read: () => Promise<T>) =>
    async (): Promise<T> => {
      try {
        return await read();
      } catch (err) {
        signal.throwIfAborted();
        throw err;
      }
    };
  Object.defineProperty(res, "bytes", { value: guard(res.bytes.bind(res)), configurable: true });
  Object.defineProperty(res, "arrayBuffer", { value: guard(res.arrayBuffer.bind(res)), configurable: true });
  Object.defineProperty(res, "json", { value: guard(res.json.bind(res)), configurable: true });
  return res;
}

/** Shared HTTP client with connection pooling + cookie persistence + auto UA. */
export const http = {
  async fetch(url: string, opts: FetchOpts = {}): ReturnType<Impit["fetch"]> {
    const userHeaders = toHeaderRecord(opts.headers);
    const headers: Record<string, string> = {
      "User-Agent": selectUserAgent(url),
      ...userHeaders,
    };
    const res = await _impit.fetch(url, { ...opts, headers });
    return opts.signal != null ? abortAwareBody(res, opts.signal) : res;
  },
};
