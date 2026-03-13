import { Hono } from "hono";
import { db } from "@/DB/Client";
import { media } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";

export const mediaRoute = new Hono();

/** GET /api/media/:id — Serve media file or metadata */
mediaRoute.get("/:id", async (c) => {
  const mediaId = parseInt(c.req.param("id"), 10);
  if (Number.isNaN(mediaId)) {
    return c.json({ error: "Invalid media id" }, 400);
  }

  const row = db.select().from(media).where(eq(media.id, mediaId)).get();

  if (row === undefined) {
    return c.json({ error: "Media not found" }, 404);
  }

  if (row.filePath !== null) {
    const buffer = await readFile(row.filePath);
    return new Response(buffer);
  }

  return c.json(row);
});
