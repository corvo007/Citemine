import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

function authority(value: string): URL {
  const url = new URL(`http://${value}`);
  if (!url.hostname || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`Invalid host in CITEMINE_ALLOWED_HOSTS: ${value}`);
  }
  return url;
}

const allowed = [
  "localhost",
  "127.0.0.1",
  "[::1]",
  ...(process.env["CITEMINE_ALLOWED_HOSTS"] ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean),
].map(authority);

export function isAllowedHost(host: string): boolean {
  try {
    const url = authority(host);
    return allowed.some((entry) => entry.hostname === url.hostname && (!entry.port || entry.port === url.port));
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

export function isConnectorOrigin(path: string, origin?: string): boolean {
  return path.startsWith("/api/browser-connector/") && /^chrome-extension:\/\/[a-p]{32}$/.test(origin ?? "");
}

/** Applies before every route, including settings, multipart uploads and shutdown. */
export const localServerSecurity: MiddlewareHandler = async (c, next) => {
  if (!isAllowedHost(c.req.header("host") ?? "")) throw new HTTPException(403, { message: "Host is not allowed" });
  const origin = c.req.header("origin");
  const extension = isConnectorOrigin(c.req.path, origin);
  if (origin != null && !isAllowedOrigin(origin) && !extension)
    throw new HTTPException(403, { message: "Origin is not allowed" });
  if (
    !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
    c.req.header("sec-fetch-site") === "cross-site" &&
    !extension
  ) {
    throw new HTTPException(403, { message: "Cross-site writes are not allowed" });
  }
  await next();
};
