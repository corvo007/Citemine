/**
 * Shared HTTP client — singleton Impit instance for all external API calls.
 *
 * Replaces native fetch() with connection pooling, cookie jar, and proxy support.
 * Does NOT use TLS fingerprinting (Chrome fingerprint triggers stricter CF checks
 * on publisher sites — verified 2026-03-26).
 *
 * Usage: import { http } from "@/Lib/HttpClient";
 *        const res = await http.fetch(url, { timeout: 10_000 });
 */

import { Impit } from "impit";
import { CookieJar } from "tough-cookie";

const jar = new CookieJar();

/** Shared HTTP client with connection pooling + cookie persistence */
export const http = new Impit({
  timeout: 15_000,
  cookieJar: jar,
  headers: { "User-Agent": "citemine/1.0" },
});
