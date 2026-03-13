import { Hono } from "hono";
import { cors } from "hono/cors";
import { settingsRoute } from "@/routes/settings";

const app = new Hono();

app.use("*", cors());

// Global error handler (the ONE place catch is allowed per CLAUDE.md)
app.onError((err, c) => {
  console.error("[ERROR]", err.message, err.stack);
  return c.json({ error: err.message }, 500);
});

app.route("/api/settings", settingsRoute);

app.get("/health", (c) => c.json({ status: "ok" }));

export default app;
