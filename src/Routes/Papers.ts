import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { runIngestionPipeline } from "@/Services/Ingestion/IngestionPipeline";
import { mkdirSync, existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { eq } from "drizzle-orm";

const UPLOAD_DIR = "data/papers/local";

export const papersRoute = new Hono();

/** GET /api/papers — list all ingested papers */
papersRoute.get(
  "/",
  describeRoute({
    tags: ["Papers"],
    summary: "列出所有已入库论文",
    responses: { 200: { description: "works 表全量记录" } },
  }),
  (c) => {
    const libraryId = getCurrentLibraryId();
    const rows = db.select().from(works).where(eq(works.libraryId, libraryId)).all();
    return c.json(rows);
  },
);

/** POST /api/papers/upload — upload one or more PDFs and ingest via pipeline */
papersRoute.post(
  "/upload",
  describeRoute({
    tags: ["Papers"],
    summary: "上传 PDF 并触发 ingestion",
    description: "multipart/form-data，字段名 file，支持多文件",
    responses: {
      201: { description: "ingestion 结果：total / ingested / duplicates / failed" },
      400: { description: "未上传 PDF 文件" },
    },
  }),
  async (c) => {
    const libraryId = getCurrentLibraryId(); // snapshot at entry
    const formData = await c.req.formData();
    const allEntries = formData.getAll("file");
    const files: File[] = [];
    for (const entry of allEntries) {
      if (typeof entry !== "string" && "name" in entry && entry.name.endsWith(".pdf")) {
        files.push(entry as File);
      }
    }

    if (files.length === 0) {
      return c.json({ error: "No PDF files uploaded" }, 400);
    }

    if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });

    // Save all files to disk
    const items = await Promise.all(
      files.map(async (file) => {
        const workId = crypto.randomUUID();
        const savePath = `${UPLOAD_DIR}/${workId}-${basename(file.name)}`;
        await writeFile(savePath, Buffer.from(await file.arrayBuffer()));
        return {
          input: { workId, pdfPath: savePath, sourceMode: "local" as const },
        };
      }),
    );

    // Run through unified pipeline (Semaphore + BoundedQueue + batched embed)
    const results = await runIngestionPipeline(items, { libraryId });

    return c.json(
      {
        total: results.length,
        ingested: results.filter((r) => r.status === "ingested").length,
        duplicates: results.filter((r) => r.status === "duplicate").length,
        failed: results.filter((r) => r.status === "failed").length,
        results,
      },
      201,
    );
  },
);
