import { Hono } from "hono";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { ingestPaper } from "@/Services/Ingestion/Ingestion";
import { mkdirSync, existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";

const UPLOAD_DIR = "data/papers/local";

export const papersRoute = new Hono();

/** GET /api/papers — list all ingested papers */
papersRoute.get("/", (c) => {
  const rows = db.select().from(works).all();
  return c.json(rows);
});

/** POST /api/papers/upload — upload a PDF and ingest it */
papersRoute.post("/upload", async (c) => {
  const formData = await c.req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return c.json({ error: "No file uploaded" }, 400);
  }

  if (!file.name.endsWith(".pdf")) {
    return c.json({ error: "Only PDF files are supported" }, 400);
  }

  // Ensure upload directory exists
  if (!existsSync(UPLOAD_DIR)) {
    mkdirSync(UPLOAD_DIR, { recursive: true });
  }

  const savePath = `${UPLOAD_DIR}/${file.name}`;
  await writeFile(savePath, Buffer.from(await file.arrayBuffer()));

  const workId = generateId();
  const actualId = await ingestPaper({
    workId,
    pdfPath: savePath,
    sourceMode: "local",
  });

  return c.json({ workId: actualId, fileName: file.name, status: "ingested" }, 201);
});

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
