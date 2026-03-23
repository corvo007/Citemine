/**
 * Request logging middleware and utilities.
 * Provides structured request/response logging for API routes.
 */

import type { Context, Next } from "hono";
import { isApiError } from "./ApiError";

export interface RequestLogContext {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestId: string;
  error?: {
    name: string;
    message: string;
    code?: string;
    stack?: string;
  };
}

function generateRequestId(): string {
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Log a request/response with structured format.
 */
export function logRequest(ctx: RequestLogContext): void {
  const statusEmoji = ctx.status < 400 ? "✓" : ctx.status < 500 ? "⚠" : "✗";
  const baseMsg = `${statusEmoji} [${ctx.requestId}] ${ctx.method} ${ctx.path} ${ctx.status} (${ctx.durationMs}ms)`;

  if (ctx.error) {
    console.error(`${baseMsg}`);
    const codeSuffix = ctx.error.code !== undefined && ctx.error.code !== "" ? ` (${ctx.error.code})` : "";
    console.error(`  └─ ${ctx.error.name}: ${ctx.error.message}${codeSuffix}`);
    if (ctx.error.stack !== undefined && ctx.error.stack !== "" && ctx.status >= 500) {
      console.error(`  └─ Stack: ${ctx.error.stack.split("\n").slice(1, 4).join("\n     ")}`);
    }
  } else {
    console.log(baseMsg);
  }
}

/**
 * Request logging middleware for Hono.
 * Logs all incoming requests with timing and status.
 */
export async function requestLoggerMiddleware(c: Context, next: Next): Promise<Response> {
  const requestId = generateRequestId();
  const start = performance.now();
  const method = c.req.method;
  const path = c.req.path;

  // Add request ID to context for use in handlers
  c.set("requestId", requestId);

  let status = 200;
  let error: RequestLogContext["error"];

  try {
    await next();
    status = c.res.status;
  } catch (err) {
    if (isApiError(err)) {
      status = err.status;
      error = {
        name: err.name,
        message: err.message,
        code: err.code,
      };
    } else if (err instanceof Error) {
      status = 500;
      error = {
        name: err.name,
        message: err.message,
        stack: err.stack,
      };
    } else {
      status = 500;
      error = {
        name: "UnknownError",
        message: String(err),
      };
    }
    throw err;
  } finally {
    const durationMs = Math.round(performance.now() - start);
    logRequest({
      method,
      path,
      status,
      durationMs,
      requestId,
      error,
    });
  }

  return c.res;
}

/**
 * Log a custom operation (useful for background tasks like ingestion).
 */
export function logOperation(
  operation: string,
  status: "start" | "success" | "error",
  details?: Record<string, unknown>,
): void {
  const emoji = status === "start" ? "▶" : status === "success" ? "✓" : "✗";
  const msg = `${emoji} ${operation}`;
  if (details) {
    console.log(`${msg} ${JSON.stringify(details)}`);
  } else {
    console.log(msg);
  }
}
