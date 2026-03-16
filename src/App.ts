import { Hono } from "hono";
import { cors } from "hono/cors";
import { describeRoute, openAPIRouteHandler } from "hono-openapi";
import { swaggerUI } from "@hono/swagger-ui";
import { settingsRoute } from "@/Routes/Settings";
import { papersRoute } from "@/Routes/Papers";
import { queriesRoute } from "@/Routes/Queries";
import { mediaRoute } from "@/Routes/Media";
import { librariesRoute } from "@/Routes/Libraries";
import { zoteroRoute } from "@/Routes/Zotero";

const app = new Hono();

app.use(
  "*",
  cors({
    origin: (origin) => (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ? origin : null),
  }),
);

// Global error handler (the ONE place catch is allowed per CLAUDE.md)
app.onError((err, c) => {
  console.error("[ERROR]", err.message, err.stack);
  return c.json({ error: err.message }, 500);
});

app.route("/api/settings", settingsRoute);
app.route("/api/papers", papersRoute);
app.route("/api/queries", queriesRoute);
app.route("/api/media", mediaRoute);
app.route("/api/libraries", librariesRoute);
app.route("/api/zotero", zoteroRoute);

app.get(
  "/health",
  describeRoute({
    tags: ["System"],
    summary: "健康检查",
    responses: { 200: { description: '{ status: "ok" }' } },
  }),
  (c) => c.json({ status: "ok" }),
);

// ─── OpenAPI Documentation ───

app.get(
  "/api/doc",
  openAPIRouteHandler(app, {
    documentation: {
      openapi: "3.1.0",
      info: {
        title: "CiteMine API",
        version: "0.1.0",
        description: "学术多模态证据搜索引擎 API",
      },
      servers: [{ url: "http://localhost:3000", description: "本地开发" }],
    },
  }),
);

app.get("/api/ui", swaggerUI({ url: "/api/doc" }));

export default app;
