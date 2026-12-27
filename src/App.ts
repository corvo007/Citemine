import { browserConnectorRoute } from "@/Routes/BrowserConnector";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { describeRoute, openAPIRouteHandler } from "hono-openapi";
import { swaggerUI } from "@hono/swagger-ui";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { settingsRoute } from "@/Routes/Settings";
import { papersRoute } from "@/Routes/Papers";
import { citationsRoute } from "@/Routes/Citations";
import { queriesRoute } from "@/Routes/Queries";
import { queryExplainRoute } from "@/Routes/QueryExplain";
import { followUpsRoute } from "@/Routes/FollowUps";
import { mediaRoute } from "@/Routes/Media";
import { librariesRoute } from "@/Routes/Libraries";
import { zoteroRoute } from "@/Routes/Zotero";
import { reindexRoute } from "@/Routes/Reindex";
import { daemonRoute } from "@/Routes/Daemon";
import { domainRoute } from "@/Routes/Domain";
import { discourseRoute } from "@/Routes/Discourse";
import { localModelsRoute } from "@/Routes/LocalModels";
import { pluginsRoute } from "@/Routes/Plugins";
import {
  isApiError,
  NotFoundError as ApiNotFoundError,
  InternalError,
  BadRequestError,
  ProviderError,
  TimeoutError,
  ServiceUnavailableError,
  AuthError,
  RateLimitError,
  ConflictError,
  ValidationError,
} from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { requestLoggerMiddleware, routeLabel } from "@/Lib/Server/RequestLogger";
import { captureError } from "@/Lib/Telemetry/Telemetry";
import { telemetryRoute } from "@/Routes/Telemetry";
import { feedbackRoute } from "@/Routes/Feedback";
import { formatZodError } from "@/Lib/Server/Validator";
import { log } from "@/Lib/Logger";
import {
  localServerSecurity,
  isAllowedCorsOrigin,
  isConnectorOrigin,
  isAuthEnabled,
} from "@/Lib/Server/LocalServerSecurity";
import { frontendMiddleware, frontendRoot } from "@/Lib/Server/Frontend";
import { CITEMINE_VERSION, citemineBuildId } from "@/Lib/Server/Version";
import { getRunningTaskIds } from "@/Lib/Pipeline/TaskRegistry";
import { isLocalModelDownloadRunning } from "@/Lib/LocalModels/Download";
import { resolveDataDir } from "@/Lib/Paths";

// Type declaration for Hono context variables
type Variables = {
  requestId: string;
};

const app = new Hono<{ Variables: Variables }>();
/** The pages this daemon serves (null in development, where Vite serves them); /health reports it. */
const frontend = frontendRoot();

// Request logging middleware
app.use("*", requestLoggerMiddleware);
app.use(
  "*",
  cors({
    origin: (origin, c) => (isAllowedCorsOrigin(origin) || isConnectorOrigin(c.req.path, origin) ? origin : null),
    allowHeaders: ["Authorization", "Content-Type", "X-CiteMine-Receipt", "X-CiteMine-Client"],
    allowMethods: ["GET", "POST", "OPTIONS"],
  }),
);
app.use("*", localServerSecurity);

// Global error handler
app.onError((err, c) => {
  const requestId = c.get("requestId") as string | undefined;

  // 1. ApiError instances (our unified error class — the primary path)
  if (isApiError(err)) {
    return c.json(err.toJSON(requestId), err.status);
  }

  // 2. Hono HTTPException (thrown by Hono middleware and routes)
  if (err instanceof HTTPException) {
    const status = err.status;
    const message = err.message;

    // Map status codes to appropriate error types
    if (status === 400) {
      const e = new BadRequestError(message, { cause: err.cause });
      return c.json(e.toJSON(requestId), status);
    }
    if (status === 401 || status === 403) {
      const e = new AuthError(message || "Access denied", undefined, { cause: err.cause });
      return c.json(e.toJSON(requestId), status);
    }
    if (status === 404) {
      const e = new ApiNotFoundError(message);
      return c.json(e.toJSON(requestId), status);
    }
    if (status === 409) {
      const e = new ConflictError(message, { cause: err.cause });
      return c.json(e.toJSON(requestId), status);
    }
    if (status === 422) {
      const e = new ValidationError(message, { cause: err.cause });
      return c.json(e.toJSON(requestId), status);
    }
    if (Number(status) === 429) {
      const e = new RateLimitError(message, undefined, { cause: err.cause });
      return c.json(e.toJSON(requestId), 429);
    }
    if (status === 502) {
      const e = new ProviderError(message, undefined, true, { cause: err.cause });
      return c.json(e.toJSON(requestId), status);
    }
    if (status === 503) {
      const e = new ServiceUnavailableError(message, undefined, { cause: err.cause });
      return c.json(e.toJSON(requestId), status);
    }
    if (status === 504) {
      const e = new TimeoutError(message, undefined, { cause: err.cause });
      return c.json(e.toJSON(requestId), status);
    }
    // Generic HTTPException fallback
    const code = status >= 500 ? "INTERNAL_ERROR" : status >= 400 ? "BAD_REQUEST" : `HTTP_${status}`;
    return c.json(
      {
        error: message,
        code,
        requestId,
        retryable: status >= 500 || Number(status) === 429,
      },
      status,
    );
  }

  // 3. ZodError — use shared formatter (no `as unknown as`)
  if (err instanceof ZodError) {
    const { error, body } = formatZodError(err, requestId);
    return c.json(body, error.status);
  }

  // 4. AbortError / client disconnect (@hono/node-server aborts with a plain Error)
  if (err.name === "AbortError" || c.req.raw.signal.aborted) {
    return new Response(null, { status: 499 }); // Client Closed Request
  }

  // 5. Catch-all — unknown errors (including internal/upstream SyntaxError) surface as 500, with what they
  //    say: the page shows it, and a bare "Internal server error" sent the user to the log for every one.
  //    Malformed JSON request bodies are caught at the zValidator("json") entry as HTTPException(400).
  log.error({ module: "App", errName: err.name, stack: err.stack }, err.message);
  captureError(err, { area: `http:${routeLabel(c)}`, ...(requestId != null && { tags: { request_id: requestId } }) });
  const internalErr = new InternalError(errorText(err) || "Internal server error");
  return c.json(internalErr.toJSON(requestId), internalErr.status);
});

app.route("/api/browser-connector", browserConnectorRoute);
app.route("/api/settings", settingsRoute);
app.route("/api/papers/citations", citationsRoute);
app.route("/api/papers", papersRoute);
app.route("/api/queries", queriesRoute);
app.route("/api/queries", queryExplainRoute);
app.route("/api/queries", followUpsRoute);
app.route("/api/media", mediaRoute);
app.route("/api/libraries", librariesRoute);
app.route("/api/zotero", zoteroRoute);
app.route("/api/reindex", reindexRoute);
app.route("/api/daemon", daemonRoute);
app.route("/api/domain", domainRoute);
app.route("/api/discourse", discourseRoute);
app.route("/api/local-models", localModelsRoute);
app.route("/api/plugins", pluginsRoute);
app.route("/api/telemetry", telemetryRoute);
app.route("/api/feedback", feedbackRoute);

app.get(
  "/health",
  describeRoute({
    tags: ["System"],
    summary: "健康检查",
    responses: { 200: { description: '{ status: "ok", service: "citemine", version, build, dataDir, frontend }' } },
  }),
  async (c) =>
    c.json({
      status: "ok",
      service: "citemine",
      version: CITEMINE_VERSION,
      build: await citemineBuildId(),
      dataDir: resolveDataDir(),
      frontend: frontend != null,
      authRequired: isAuthEnabled(),
    }),
);

// Shutdown callback — injected by Daemon.ts via setShutdownCallback()
let shutdownCallback: (() => Promise<void>) | null = null;

export function setShutdownCallback(cb: () => Promise<void>): void {
  shutdownCallback = cb;
}

/** Whether any tracked task or daemon-level local model download is currently active. */
export function isDaemonBusy(): boolean {
  return getRunningTaskIds().size > 0 || isLocalModelDownloadRunning();
}

app.post("/shutdown/idle", (c) => {
  if (isDaemonBusy()) return c.json({ error: "Tasks are running; restart postponed" }, 409);
  if (shutdownCallback == null) return c.json({ error: "No shutdown handler registered" }, 503);
  setImmediate(() => void shutdownCallback?.());
  return c.json({ ok: true });
});

app.post(
  "/shutdown",
  describeRoute({
    tags: ["System"],
    summary: "优雅关闭 daemon",
    responses: { 200: { description: "{ ok: true }" } },
  }),
  (c) => {
    if (shutdownCallback == null) return c.json({ error: "No shutdown handler registered" }, 503);
    log.info({ module: "Daemon" }, "Received /shutdown request");
    setImmediate(() => void shutdownCallback?.());
    return c.json({ ok: true });
  },
);

// ─── OpenAPI Documentation ───

app.get(
  "/api/doc",
  openAPIRouteHandler(app, {
    documentation: {
      openapi: "3.1.0",
      info: {
        title: "CiteMine API",
        version: CITEMINE_VERSION,
        description: "学术多模态证据搜索引擎 API",
      },
      servers: [{ url: "http://localhost:3000", description: "本地开发" }],
    },
  }),
);

app.get("/api/ui", swaggerUI({ url: "/api/doc" }));

// ─── 404 Handler (catch-all for unmatched routes) ───

app.use("*", frontendMiddleware(frontend));

app.notFound((c) => {
  const requestId = c.get("requestId") as string | undefined;
  const notFoundErr = new ApiNotFoundError("Route not found");
  return c.json(notFoundErr.toJSON(requestId), notFoundErr.status);
});

export default app;
