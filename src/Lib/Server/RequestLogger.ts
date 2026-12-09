/**
 * Request logging middleware for Hono.
 * Injects requestId into AsyncLocalStorage so all downstream log.* calls
 * automatically include it.
 */

import type { Context, Next } from "hono";
import { matchedRoutes } from "hono/route";
import { isApiError } from "../Errors/ApiError";
import { logContext, log, getBaseLogger } from "../Logger";
import { recordApiRequest } from "@/Lib/Telemetry/Telemetry";
import { clientKindSchema, type ClientKind } from "@/Types/Telemetry";

/** The client a request came from: CLI and MCP name themselves; a page is told apart by the desktop shell's user agent. */
export function clientKind(c: Context): ClientKind {
  const declared = clientKindSchema.safeParse(c.req.header("x-citemine-client"));
  if (declared.success) return declared.data;
  const agent = c.req.header("user-agent") ?? "";
  if (agent.includes("Electron/")) return "desktop";
  return agent.includes("Mozilla/") ? "web" : "other";
}

/**
 * The pattern of the route that answered (`/api/queries/:id`), never the concrete path, which can carry
 * IDs and names. The middleware mounted on `*` match every request; the handler is the last other match.
 */
export function routeLabel(c: Context): string {
  const handler = matchedRoutes(c)
    .filter((route) => route.path !== "/*" && route.path !== "*")
    .at(-1);
  const method = c.req.method === "POST" ? "POST" : "GET";
  return `${method} ${handler?.path ?? "/*"}`;
}

/** High-frequency polling endpoints whose successful 2xx responses would flood app logs. */
export const QUIET_POLL_PATHS = new Set(["/health", "/api/daemon/logs", "/api/browser-connector/next"]);

function generateRequestId(): string {
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Hono middleware: generates requestId, injects into ALS, logs request/response.
 * All downstream code that imports `log` from Logger.ts automatically gets requestId.
 */
export async function requestLoggerMiddleware(c: Context, next: Next): Promise<Response> {
  const requestId = generateRequestId();
  c.set("requestId", requestId);

  const child = getBaseLogger().child({ requestId, method: c.req.method, path: c.req.path });
  const store = new Map<string, unknown>();
  store.set("logger", child);

  return logContext.run(store, async () => {
    const start = performance.now();
    let status = 200;

    try {
      await next();
      status = c.res.status;
    } catch (err) {
      if (isApiError(err)) {
        status = err.status;
        log.warn({ status, code: err.code }, `${err.name}: ${err.message}`);
      } else if ((err instanceof Error && err.name === "AbortError") || c.req.raw.signal.aborted) {
        status = 499;
      } else if (err instanceof Error) {
        status = 500;
        log.error({ err }, `Unhandled: ${err.message}`);
      } else {
        status = 500;
        log.error(`Unhandled: ${String(err)}`);
      }
      throw err;
    } finally {
      const durationMs = Math.round(performance.now() - start);
      const route = routeLabel(c);
      if (c.req.path.startsWith("/api/") && !c.req.path.startsWith("/api/telemetry") && c.req.method !== "OPTIONS") {
        recordApiRequest(clientKind(c), route, status, durationMs);
      }
      if (status >= 500) {
        log.error({ status, durationMs, route }, `request failed: ${route} -> ${status} (${durationMs}ms)`);
      } else if (status === 499) {
        log.debug({ status, durationMs }, "client closed request");
      } else if (status >= 400) {
        log.warn({ status, durationMs, route }, `request error: ${route} -> ${status} (${durationMs}ms)`);
      } else if (!QUIET_POLL_PATHS.has(c.req.path)) {
        log.info({ status, durationMs }, "request complete");
      }
    }

    return c.res;
  });
}

/**
 * Log a custom operation (used by Papers.ts for ingestion tracking).
 */
export function logOperation(
  operation: string,
  status: "start" | "success" | "error",
  details?: Record<string, unknown>,
): void {
  const msg = `${operation} ${status}`;
  if (status === "error") {
    log.error({ module: operation, ...details }, msg);
  } else {
    log.info({ module: operation, ...details }, msg);
  }
}
