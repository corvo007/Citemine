import { z } from "zod";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { getCurrentLibraryId } from "@/Services/Library";
import {
  listLibraryPapers,
  getPaperMetadata,
  removePaperFromLibrary,
  getCorpusOverview,
  getPaperSourceBreakdown,
} from "@/Services/Library/PaperRepository";
import { runIngestionPipeline } from "@/Services/Ingestion/IngestionPipeline";
import { BadRequestError, NotFoundError } from "@/Lib/ApiError";
import { logOperation } from "@/Lib/RequestLogger";
import { mkdirSync, existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { type SseWriter, createObserverSseResponse } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { runWithLogContext } from "@/Lib/Logger";
import { DATA_DIR } from "@/DB/Client";
import {
  startBackgroundTask,
  attachObserver,
  detachObserver,
  cancelTask,
  isTaskKnown,
} from "@/Lib/Pipeline/TaskRegistry";

const UPLOAD_DIR = join(DATA_DIR, "papers", "local");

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
    const libraryId = c.req.query("libraryId") ?? getCurrentLibraryId();
    return c.json(listLibraryPapers(libraryId));
  },
);

/** GET /api/papers/stats — corpus overview + source breakdown */
papersRoute.get(
  "/stats",
  describeRoute({
    tags: ["Papers"],
    summary: "论文统计（语料概览 + 来源分布）",
    responses: { 200: { description: "overview + sources" } },
  }),
  (c) => {
    const libraryId = c.req.query("libraryId") ?? getCurrentLibraryId();
    const overview = getCorpusOverview(libraryId);
    const sources = getPaperSourceBreakdown(libraryId);
    return c.json({ overview, sources });
  },
);

/** GET /api/papers/:id — single paper metadata */
papersRoute.get(
  "/:id",
  describeRoute({
    tags: ["Papers"],
    summary: "获取单篇论文元数据",
    responses: {
      200: { description: "论文元数据" },
      404: { description: "论文不存在" },
    },
  }),
  (c) => {
    const paperId = c.req.param("id");
    const libraryId = c.req.query("libraryId") ?? getCurrentLibraryId();
    const paper = getPaperMetadata(paperId, libraryId);
    if (paper == null) throw new NotFoundError(`Paper not found: ${paperId}`);
    return c.json(paper);
  },
);

/** POST /api/papers/remove — remove paper from library */
papersRoute.post(
  "/remove",
  describeRoute({
    tags: ["Papers"],
    summary: "从 library 中移除论文",
    responses: {
      200: { description: "已移除" },
      404: { description: "论文不存在" },
    },
  }),
  zValidator("json", z.object({ paperId: z.string().min(1), libraryId: z.string().optional() })),
  (c) => {
    const body = c.req.valid("json");
    const libraryId = body.libraryId ?? getCurrentLibraryId();
    const paper = getPaperMetadata(body.paperId, libraryId);
    if (paper == null) throw new NotFoundError(`Paper not found: ${body.paperId}`);
    removePaperFromLibrary(body.paperId, libraryId);
    return c.json({ removed: body.paperId });
  },
);

/**
 * POST /api/papers/upload — upload PDFs and ingest via pipeline (background task).
 *
 * Files are saved to disk synchronously. Ingestion runs in the background.
 * Returns SSE stream with progress events. Survives page refresh —
 * reconnect via GET /api/papers/tasks/:id/stream.
 */
papersRoute.post(
  "/upload",
  describeRoute({
    tags: ["Papers"],
    summary: "上传 PDF 并触发后台 ingestion（返回 SSE 进度流）",
    description: "multipart/form-data，字段名 file，支持多文件。断开不取消。",
    responses: {
      200: {
        description: "SSE event stream (progress → op_result → done)",
        content: { "text/event-stream": {} },
      },
      400: { description: "未上传 PDF 文件" },
    },
  }),
  async (c) => {
    const libraryId = getCurrentLibraryId();
    const formData = await c.req.formData();
    const allEntries = formData.getAll("file");
    const files: File[] = [];
    for (const entry of allEntries) {
      if (typeof entry !== "string" && "name" in entry && entry.name.endsWith(".pdf")) {
        files.push(entry as File);
      }
    }

    if (files.length === 0) {
      throw new BadRequestError("No PDF files uploaded");
    }
    if (files.length > 50) {
      throw new BadRequestError("Too many files (max 50 per upload)");
    }
    const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB
    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        throw new BadRequestError(`File "${file.name}" exceeds 100 MB limit`);
      }
    }

    if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });

    // Save files to disk BEFORE entering background task (formData is request-scoped)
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

    const taskId = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    logOperation("Ingestion", "start", { taskId, fileCount: files.length, libraryId });

    // Run ingestion in background
    startBackgroundTask(taskId, async (write, signal) =>
      runWithLogContext({ taskId, libraryId }, async () => {
        write("status", { step: "ingesting", detail: `Processing ${items.length} PDF(s)`, taskId });

        const progress = createProgressReporter({
          sseWriter: write,
          sseLevel: "paper",
        });

        const results = await runIngestionPipeline(items, { libraryId, signal, progress });

        const summary = {
          total: results.length,
          ingested: results.filter((r) => r.status === "ingested").length,
          duplicates: results.filter((r) => r.status === "duplicate").length,
          failed: results.filter((r) => r.status === "failed").length,
        };

        if (summary.failed > 0) {
          logOperation("Ingestion", "error", summary);
        } else {
          logOperation("Ingestion", "success", summary);
        }

        write("upload_result", { ...summary, results });
      }),
    );

    // Return SSE as first observer
    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        write("status", { step: "init", detail: "Upload started", taskId });
        attachObserver(taskId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(taskId, observerWrite);
      },
    );
  },
);

/** GET /api/papers/tasks/:id/stream — Reconnect to a running upload task */
papersRoute.get(
  "/tasks/:id/stream",
  describeRoute({
    tags: ["Papers"],
    summary: "重连到上传/导入任务的 SSE 流",
    responses: {
      200: { description: "SSE event stream", content: { "text/event-stream": {} } },
      404: { description: "任务不存在" },
    },
  }),
  (c) => {
    const taskId = c.req.param("id");
    if (!isTaskKnown(taskId)) throw new NotFoundError(`Task not found: ${taskId}`);

    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        // attachObserver handles both running (attach + ring buffer replay)
        // and completed tasks (sends "done" directly)
        attachObserver(taskId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(taskId, observerWrite);
      },
    );
  },
);

/** POST /api/papers/tasks/:id/cancel — Cancel a running upload task */
papersRoute.post(
  "/tasks/:id/cancel",
  describeRoute({
    tags: ["Papers"],
    summary: "取消运行中的上传任务",
    responses: {
      204: { description: "已取消" },
      404: { description: "任务不存在或已完成" },
    },
  }),
  (c) => {
    const taskId = c.req.param("id");
    if (!cancelTask(taskId)) throw new NotFoundError(`Task not found or already completed: ${taskId}`);
    return c.body(null, 204);
  },
);
