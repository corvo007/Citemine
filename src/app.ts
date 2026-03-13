import { Hono } from "hono";
import { cors } from "hono/cors";
import { settingsRoute } from "@/Routes/Settings";
import { papersRoute } from "@/Routes/Papers";
import { queriesRoute } from "@/Routes/Queries";
import { mediaRoute } from "@/Routes/Media";

const app = new Hono();

app.use("*", cors());

// Global error handler (the ONE place catch is allowed per CLAUDE.md)
app.onError((err, c) => {
  console.error("[ERROR]", err.message, err.stack);
  return c.json({ error: err.message }, 500);
});

app.route("/api/settings", settingsRoute);
app.route("/api/papers", papersRoute);
app.route("/api/queries", queriesRoute);
app.route("/api/media", mediaRoute);

app.get("/health", (c) => c.json({ status: "ok" }));

export default app;
