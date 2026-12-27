import { existsSync } from "node:fs";
import { join } from "node:path";
import type { MiddlewareHandler } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { resolveResource } from "@/Lib/Paths";

/**
 * The frontend build this process serves, or null: a development daemon (tsx) has none, Vite serves
 * the pages. /health reports which, so the desktop shell does not open a window on a daemon without pages.
 */
export function frontendRoot(): string | null {
  const root = resolveResource("frontend");
  return existsSync(join(root, "index.html")) ? root : null;
}

/** One frontend build shared by the portable bundle, SEA and Docker. */
export function frontendMiddleware(root: string | null): MiddlewareHandler {
  if (root == null) return async (_c, next) => next();
  const files = serveStatic({ root });
  const index = serveStatic({ path: join(root, "index.html") });
  return async (c, next) => {
    if (!["GET", "HEAD"].includes(c.req.method) || c.req.path === "/api" || c.req.path.startsWith("/api/"))
      return next();
    const hashedAsset = /^\/assets\/.+-[\w-]+\.[\w.]+$/.test(c.req.path);
    c.header("Cache-Control", hashedAsset ? "public, max-age=31536000, immutable" : "no-cache");
    const response = await files(c, async () => {});
    if (response != null) return response;
    // Not a file: neither the 404 nor the SPA page may inherit the year-long immutable asset header.
    c.header("Cache-Control", "no-cache");
    if (c.req.path.startsWith("/assets/")) return next();
    return index(c, next);
  };
}
