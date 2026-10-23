import { Hono } from "hono";
import { z } from "zod";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { db } from "@/DB/Client";
import { DATA_DIR } from "@/DB/Client";
import { media } from "@/DB/Schema";
import { eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { extname, isAbsolute, resolve, relative } from "node:path";

const mediaIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const DATA_ROOT = resolve(DATA_DIR);

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
};

function guessMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

export const mediaRoute = new Hono();

/** GET /api/media/:id — Serve media file or metadata */
mediaRoute.get(
  "/:id",
  describeRoute({
    tags: ["Media"],
    summary: "获取媒体文件或元数据",
    description: "如果记录有 filePath，返回原始文件二进制；否则返回 JSON 元数据",
    responses: {
      200: { description: "媒体文件二进制（image/png、text/html 等）或 JSON 元数据" },
      400: { description: "无效的 media id" },
      404: { description: "媒体不存在" },
    },
  }),
  zValidator("param", mediaIdParamSchema),
  async (c) => {
    const { id } = c.req.valid("param");

    const row = db.select().from(media).where(eq(media.id, id)).get();

    if (row === undefined) {
      return c.json({ error: "Media not found" }, 404);
    }

    if (row.filePath !== null) {
      const absPath = resolve(row.filePath);
      const rel = relative(DATA_ROOT, absPath);
      if (rel.startsWith("..") || isAbsolute(rel)) {
        return c.json({ error: "Access denied: path outside data directory" }, 403);
      }
      const buffer = await readFile(absPath);
      const mimeType = row.mediaType === "table" ? "text/plain; charset=utf-8" : guessMimeType(row.filePath);
      const headers: Record<string, string> = { "Content-Type": mimeType };
      const ext = extname(row.filePath).toLowerCase();
      if (ext === ".html" || ext === ".svg") {
        headers["Content-Disposition"] = `attachment; filename="media${ext}"`;
      }
      return new Response(buffer, { headers });
    }

    return c.json(row);
  },
);
