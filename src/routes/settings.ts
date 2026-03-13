import { Hono } from "hono";
import { getSettings, updateSettings, redactSecrets } from "@/Services/Settings";

export const settingsRoute = new Hono();

settingsRoute.get("/", (c) => {
  const current = getSettings();
  return c.json(redactSecrets(current));
});

settingsRoute.patch("/", async (c) => {
  const body: unknown = await c.req.json();
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return c.json({ error: "Request body must be a JSON object" }, 400);
  }
  const updated = updateSettings(body as Record<string, unknown>);
  return c.json(redactSecrets(updated));
});
