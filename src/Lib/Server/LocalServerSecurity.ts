import { timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseAuthority(value: string): URL {
  const url = new URL(`http://${value}`);
  if (!url.hostname || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`Invalid host in CITEMINE_ALLOWED_HOSTS: ${value}`);
  }
  return url;
}

function parseOriginEntry(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== value.replace(/\/$/, "")) {
    throw new Error(`Invalid origin in CITEMINE_ALLOWED_ORIGINS: ${value}`);
  }
  return url.origin;
}

const rawAllowedHosts = (process.env["CITEMINE_ALLOWED_HOSTS"] ?? "")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);
const allowAnyHost = rawAllowedHosts.includes("*");
const allowedHosts = ["localhost", "127.0.0.1", "[::1]", ...rawAllowedHosts.filter((v) => v !== "*")].map(
  parseAuthority,
);

const rawAllowedOrigins = (process.env["CITEMINE_ALLOWED_ORIGINS"] ?? "")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);
const allowAnyOrigin = rawAllowedOrigins.includes("*");
const allowedOrigins = new Set(rawAllowedOrigins.filter((v) => v !== "*").map(parseOriginEntry));

const configuredAuthToken = process.env["CITEMINE_AUTH_TOKEN"]?.trim() ?? "";

export function isAuthEnabled(): boolean {
  return configuredAuthToken.length > 0;
}

export function extractBearerToken(authorization: string | undefined): string | undefined {
  if (authorization == null) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  const token = match?.[1]?.trim();
  return token != null && token.length > 0 ? token : undefined;
}

export function verifyAuthToken(token: string | undefined): boolean {
  if (!isAuthEnabled() || token == null || token.length === 0) return false;
  const expected = Buffer.from(configuredAuthToken);
  const actual = Buffer.from(token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function isLoopbackHost(host: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(parseAuthority(host).hostname);
  } catch {
    return false;
  }
}

export function isAllowedHost(host: string): boolean {
  try {
    const url = parseAuthority(host);
    if (allowAnyHost) return true;
    return allowedHosts.some((entry) => entry.hostname === url.hostname && (!entry.port || entry.port === url.port));
  } catch {
    return false;
  }
}

export function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return ["http:", "https:"].includes(url.protocol) && url.origin === origin && isAllowedHost(url.host);
  } catch {
    return false;
  }
}

/**
 * Origins allowed to make cross-origin API calls (e.g. a separately hosted web frontend).
 * Wildcard (`CITEMINE_ALLOWED_ORIGINS=*`) is only honored when Bearer token auth is enabled,
 * so an unauthenticated local daemon can never be opened to arbitrary websites.
 */
export function isAllowedCorsOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin) return false;
    if (isAllowedOrigin(origin)) return true;
    if (allowedOrigins.has(origin)) return true;
    return allowAnyOrigin && isAuthEnabled();
  } catch {
    return false;
  }
}

export function isConnectorOrigin(path: string, origin?: string): boolean {
  return path.startsWith("/api/browser-connector/") && /^chrome-extension:\/\/[a-p]{32}$/.test(origin ?? "");
}

function isProtectedPath(path: string): boolean {
  if (path === "/shutdown" || path === "/shutdown/idle") return true;
  if (path === "/api" || path.startsWith("/api/")) {
    // Browser connector routes enforce their own pairing-code / connector-token / auth-token matrix.
    if (path.startsWith("/api/browser-connector/")) return false;
    return true;
  }
  return false;
}

/** Applies before every route, including settings, multipart uploads and shutdown. */
export const localServerSecurity: MiddlewareHandler = async (c, next) => {
  const host = c.req.header("host") ?? "";
  if (!isAllowedHost(host)) throw new HTTPException(403, { message: "Host is not allowed" });

  const path = c.req.path;
  const origin = c.req.header("origin");
  const extension = isConnectorOrigin(path, origin);
  const corsOrigin = origin != null && isAllowedCorsOrigin(origin);

  if (origin != null && !corsOrigin && !extension) {
    throw new HTTPException(403, { message: "Origin is not allowed" });
  }

  // CORS preflight carries no credentials; let the cors() middleware answer it.
  if (c.req.method === "OPTIONS") {
    await next();
    return;
  }

  if (
    !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
    c.req.header("sec-fetch-site") === "cross-site" &&
    !extension
  ) {
    // Separately hosted frontends make cross-site writes with an explicit Bearer token;
    // reject cross-site writes unless token auth is enabled and the Origin is allowlisted.
    if (!(isAuthEnabled() && corsOrigin)) {
      throw new HTTPException(403, { message: "Cross-site writes are not allowed" });
    }
  }

  if ((path === "/shutdown" || path === "/shutdown/idle") && !isLoopbackHost(host)) {
    throw new HTTPException(403, { message: "Remote shutdown is not allowed" });
  }

  if (isAuthEnabled() && isProtectedPath(path)) {
    const token = extractBearerToken(c.req.header("authorization"));
    if (!verifyAuthToken(token)) {
      throw new HTTPException(401, { message: "Authentication required" });
    }
  }

  await next();
};
