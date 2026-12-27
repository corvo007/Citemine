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
 *   2. Polite UA `citemine/1.0 (+https://github.com/corvo007/Citemine; mailto:<contactEmail>)`
 *      — sent ONLY to academic polite-pool API hosts (Crossref, OpenAlex,
 *      Unpaywall, Europe PMC/EBI, NCBI) so the user's private email is never
 *      leaked to unrelated hosts (Sci-Hub mirrors, third-party OCR, etc.).
 *      All other hosts receive plain `citemine/1.0`.
 *   3. Caller-supplied `User-Agent` header wins over both (e.g. Zotero and custom
 *      provider clients).
 *
 * Usage: import { http } from "@/Lib/HttpClient";
 *        const res = await http.fetch(url, { timeout: 10_000 });
 */

import { Impit } from "impit";
import { compactImpitError } from "@/Lib/Errors/ImpitError";
import { log } from "@/Lib/Logger";
import { isBypassedUrl, normalizeProxyUrlForImpit, type GlobalProxySetting } from "@/Lib/Proxy";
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
const PLAIN_UA = "citemine/1.0";

/** Hosts where a browser-style UA underperforms vs `curl/X`. Anchored regex
 * covers subdomains without accidentally matching `mdpi.evil.com`. */
const UA_BY_DOMAIN: ReadonlyArray<readonly [RegExp, string]> = [[/(^|\.)mdpi(-res)?\.com$/i, CURL_UA]];

/** Academic API hosts that explicitly use `mailto:` in User-Agent for polite-pool routing.
 * Contact email is never attached to requests for any other host. */
const POLITE_EMAIL_HOSTS: readonly RegExp[] = [
  /(^|\.)crossref\.org$/i,
  /(^|\.)openalex\.org$/i,
  /(^|\.)unpaywall\.org$/i,
  /(^|\.)ebi\.ac\.uk$/i,
  /(^|\.)ncbi\.nlm\.nih\.gov$/i,
];

function politeUserAgent(): string {
  return _contactEmail.length > 0
    ? `citemine/1.0 (+https://github.com/corvo007/Citemine; mailto:${_contactEmail})`
    : PLAIN_UA;
}

/** Pick the appropriate User-Agent for a target URL. Exposed for tests / debug. */
export function selectUserAgent(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    /* malformed URL — fall through to plain UA */
  }
  for (const [re, ua] of UA_BY_DOMAIN) {
    if (re.test(host)) return ua;
  }
  if (host.length > 0 && POLITE_EMAIL_HOSTS.some((re) => re.test(host))) {
    return politeUserAgent();
  }
  return PLAIN_UA;
}

// ─── Impit wrapper ───

const DEFAULT_TIMEOUT_MS = 15_000;

const _directImpit = new Impit({
  timeout: DEFAULT_TIMEOUT_MS,
  cookieJar: jar,
});

let _proxySetting: GlobalProxySetting | null = null;
let _proxyImpit: Impit | null = null;

/**
 * Hot-update the global outbound proxy for Impit requests.
 * When disabled or empty, restores default behavior (direct, or process HTTP_PROXY env if set).
 */
export function setGlobalHttpProxy(proxy: GlobalProxySetting | null | undefined): void {
  const trimmed = proxy?.url.trim() ?? "";
  if (proxy == null || !proxy.enabled || trimmed.length === 0) {
    _proxySetting = null;
    _proxyImpit = null;
    return;
  }
  _proxySetting = {
    enabled: true,
    url: trimmed,
    bypass: proxy.bypass ?? [],
  };
  _proxyImpit = new Impit({
    timeout: DEFAULT_TIMEOUT_MS,
    cookieJar: jar,
    proxyUrl: normalizeProxyUrlForImpit(trimmed),
  });
}

/** Active global proxy URL normalized for Impit, or undefined when disabled or bypassed for `targetUrl`. */
export function getActiveGlobalProxyUrl(targetUrl?: string): string | undefined {
  if (_proxySetting == null || !_proxySetting.enabled) return undefined;
  if (targetUrl != null && isBypassedUrl(targetUrl, _proxySetting.bypass)) return undefined;
  return normalizeProxyUrlForImpit(_proxySetting.url);
}

export function hasCustomNodeCaBundle(): boolean {
  const extraCa = process.env["NODE_EXTRA_CA_CERTS"];
  return extraCa != null && extraCa.trim().length > 0;
}

const MISSING_ISSUER_CERT_CODES = new Set(["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_GET_ISSUER_CERT"]);

function missingIssuerCertCode(err: unknown): string | null {
  let cur: unknown = err;
  for (let depth = 0; depth < 4 && cur != null && typeof cur === "object"; depth++) {
    const code = "code" in cur ? (cur as { code?: unknown }).code : undefined;
    if (typeof code === "string" && MISSING_ISSUER_CERT_CODES.has(code)) return code;
    cur = "cause" in cur ? (cur as { cause?: unknown }).cause : undefined;
  }
  return null;
}

const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function fetchWithNodeTls(
  url: string,
  opts: FetchOpts,
  headers: Record<string, string>,
  cookieJar: CookieJar = jar,
  defaultTimeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<HttpResponse> {
  const timeoutSignal = AbortSignal.timeout(opts.timeout ?? defaultTimeoutMs);
  const combinedSignal = opts.signal != null ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;
  const followRedirects = (opts.redirect ?? "follow") === "follow";
  let currentUrl = url;
  let currentMethod = opts.method ?? "GET";
  let currentBody = opts.body as BodyInit | undefined;
  const currentHeaders: Record<string, string> = { ...headers };

  try {
    for (let hop = 0; ; hop++) {
      const cookieHeader = await cookieJar.getCookieString(currentUrl);
      const mergedHeaders: Record<string, string> =
        cookieHeader.length > 0 && currentHeaders["Cookie"] == null && currentHeaders["cookie"] == null
          ? { ...currentHeaders, Cookie: cookieHeader }
          : currentHeaders;
      const res = await globalThis.fetch(currentUrl, {
        method: currentMethod,
        headers: mergedHeaders,
        body: currentBody,
        redirect: followRedirects ? "manual" : (opts.redirect ?? "manual"),
        signal: combinedSignal,
      });
      for (const setCookie of res.headers.getSetCookie()) {
        await cookieJar.setCookie(setCookie, currentUrl).catch(() => undefined);
      }
      const location = res.headers.get("location");
      if (followRedirects && REDIRECT_STATUSES.has(res.status) && location != null && hop < MAX_REDIRECTS) {
        const nextUrl = new URL(location, currentUrl).toString();
        if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
          delete currentHeaders["Authorization"];
          delete currentHeaders["authorization"];
          delete currentHeaders["Cookie"];
          delete currentHeaders["cookie"];
        }
        if (
          res.status === 303 ||
          ((res.status === 301 || res.status === 302) && currentMethod.toUpperCase() === "POST")
        ) {
          currentMethod = "GET";
          currentBody = undefined;
          delete currentHeaders["Content-Length"];
          delete currentHeaders["content-length"];
          delete currentHeaders["Content-Type"];
          delete currentHeaders["content-type"];
        }
        await res.body?.cancel().catch(() => undefined);
        currentUrl = nextUrl;
        continue;
      }
      return opts.signal != null ? abortAwareBody(res, opts.signal) : res;
    }
  } catch (err) {
    opts.signal?.throwIfAborted();
    throw err;
  }
}

/** Per-session fetch client backed by Node's TLS stack (honors NODE_EXTRA_CA_CERTS) with an isolated cookie jar. */
export function createNodeTlsClient(cookieJar: CookieJar, defaultTimeoutMs = DEFAULT_TIMEOUT_MS): HttpClientLike {
  return {
    async fetch(resource, init = {}): Promise<HttpResponse> {
      const url =
        typeof resource === "string" ? resource : resource instanceof URL ? resource.toString() : resource.url;
      return fetchWithNodeTls(url, init, toHeaderRecord(init.headers), cookieJar, defaultTimeoutMs);
    },
  };
}

type FetchOpts = NonNullable<Parameters<Impit["fetch"]>[1]>;

/** Shared structural response contract satisfied by both ImpitResponse and native Fetch Response. */
export interface HttpResponse {
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly ok: boolean;
  readonly url: string;
  readonly body: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export interface HttpClientLike {
  fetch(resource: Parameters<Impit["fetch"]>[0], init?: FetchOpts): Promise<HttpResponse>;
}

/** Normalize opts.headers to a plain Record — handles Headers objects, arrays, and plain objects. */
function toHeaderRecord(raw: FetchOpts["headers"]): Record<string, string> {
  if (raw == null) return {};
  if (raw instanceof Headers) return Object.fromEntries(raw.entries());
  if (Array.isArray(raw)) return Object.fromEntries(raw);
  return raw as Record<string, string>;
}

/**
 * impit rejects a stop that lands before the response with the signal's AbortError, but one that lands
 * while the body is read with a plain `Error("impit: Request was aborted through AbortSignal")`, which
 * every `name === "AbortError"` check takes for a failure. Body reads rethrow the same AbortError.
 * (`text()` reads through `bytes()`.)
 */
function abortAwareBody<T extends HttpResponse>(res: T, signal: AbortSignal): T {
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
  async fetch(url: string, opts: FetchOpts = {}): Promise<HttpResponse> {
    const userHeaders = toHeaderRecord(opts.headers);
    const headers: Record<string, string> = {
      "User-Agent": selectUserAgent(url),
      ...userHeaders,
    };
    if (hasCustomNodeCaBundle()) {
      try {
        return await fetchWithNodeTls(url, opts, headers);
      } catch (err) {
        opts.signal?.throwIfAborted();
        const code = missingIssuerCertCode(err);
        if (code == null) throw err;
        let host = url;
        try {
          host = new URL(url).hostname;
        } catch {
          /* keep raw url for warning */
        }
        log.warn({ host, code }, "Node TLS missing issuer cert; retrying with Impit webpki-roots");
      }
    }
    const client =
      _proxyImpit != null && _proxySetting != null && !isBypassedUrl(url, _proxySetting.bypass)
        ? _proxyImpit
        : _directImpit;
    const res = await client.fetch(url, { ...opts, headers }).catch((err: unknown) => {
      throw compactImpitError(err);
    });
    return opts.signal != null ? abortAwareBody(res, opts.signal) : res;
  },
};
