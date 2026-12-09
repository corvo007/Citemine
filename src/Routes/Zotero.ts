import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { zoteroActionSchema } from "@/Types/Zotero";
import {
  getZoteroStatus,
  listZoteroCollections,
  importFromZotero,
  exportToZotero,
  syncFromZotero,
} from "@/Services/Zotero";
import { getLibrary } from "@/Services/Library";
import { type SseWriter, createObserverSseResponse } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import { initRunMetrics } from "@/Lib/Telemetry/RunAccumulator";
import { ingestSettled, type IngestCounts } from "@/Services/Telemetry/Runs";
import {
  startBackgroundTask,
  attachObserver,
  detachObserver,
  cancelTask,
  isTaskKnown,
} from "@/Lib/Pipeline/TaskRegistry";

export const zoteroRoute = new Hono();

/**
 * POST /api/zotero — Zotero integration (action-based).
 *
 * Quick actions (status, collections) return JSON immediately.
 * Long actions (import, export, sync) run as background tasks and return SSE.
 * Reconnect via GET /api/zotero/tasks/:id/stream.
 */
zoteroRoute.post(
  "/",
  describeRoute({
    tags: ["Zotero"],
    summary: "Zotero 集成（action-based）",
    description: [
      "action: status | collections → 即时 JSON 响应",
      "action: import | export | sync → 后台任务，返回 SSE 进度流",
      "断开不取消。可通过 GET /api/zotero/tasks/:id/stream 重连。",
    ].join("\n"),
    responses: {
      200: { description: "JSON 或 SSE event stream" },
      400: { description: "请求错误" },
    },
  }),
  zValidator("json", zoteroActionSchema),
  async (c) => {
    const body = c.req.valid("json");

    // Quick actions — return JSON immediately
    switch (body.action) {
      case "status":
        return c.json(await getZoteroStatus(body.config));
      case "collections":
        return c.json(await listZoteroCollections());
    }

    // A named library is checked up front so an unknown ID is a 404 on the request, not a task failure
    const libraryId = body.libraryId;
    if (libraryId != null) getLibrary(libraryId);
    if (body.action === "export" && body.workIds == null && libraryId == null) {
      throw new BadRequestError("Export needs workIds, or the libraryId whose papers not yet in Zotero to export");
    }

    // Long actions — run as background task with SSE progress
    const taskId = `zotero-${body.action}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Import and sync add papers; an export only writes to Zotero, so it is not counted as ingestion.
    const counts: IngestCounts = { total: 0, ingested: 0, failed: 0, papers: [], libraryId: libraryId ?? undefined };
    const count = (r: { total: number; imported: number; failed: number }) => {
      counts.total = r.total;
      counts.ingested = r.imported;
      counts.failed = r.failed;
    };
    if (body.action === "import" || body.action === "sync") initRunMetrics(taskId);
    const onSettled =
      body.action === "import"
        ? ingestSettled("zotero_import", counts, taskId)
        : body.action === "sync"
          ? ingestSettled("zotero_sync", counts, taskId)
          : undefined;

    const run = async (write: SseWriter, signal: AbortSignal) => {
      write("status", { step: body.action, detail: `Starting Zotero ${body.action}`, taskId });
      // Stage lines (items found) and per-paper lines (ingested, no PDF, exported), as uploads report them;
      // each paper's last line is also kept for the usage statistics.
      const reporter = createProgressReporter({ sseWriter: write, sseLevel: "stage" });
      const progress: typeof reporter = {
        ...reporter,
        paper(workId, step, status, message, title) {
          if (status === "done" || status === "failed") {
            const text = typeof message === "string" ? message : message?.message;
            counts.papers.push({
              title: title ?? workId,
              status: `${step}:${status}`,
              ...(text != null && { error: text }),
            });
          }
          reporter.paper(workId, step, status, message, title);
        },
      };

      switch (body.action) {
        case "import": {
          const r = await importFromZotero({
            collectionKey: body.collectionKey,
            libraryId: body.libraryId,
            signal,
            progress,
          });
          count(r);
          write("zotero_result", r);
          break;
        }
        case "export": {
          const r = await exportToZotero({
            bbtToken: body.bbtToken,
            workIds: body.workIds,
            collectionKey: body.collectionKey,
            libraryId,
            signal,
            progress,
          });
          write("zotero_result", r);
          break;
        }
        case "sync": {
          const r = await syncFromZotero({
            collectionKey: body.collectionKey,
            libraryId: body.libraryId,
            signal,
            progress,
          });
          count(r);
          write("zotero_result", r);
          break;
        }
      }
    };
    startBackgroundTask(taskId, run, { onSettled });

    // Return SSE as first observer
    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        write("status", { step: "init", detail: `Zotero ${body.action} started`, taskId });
        attachObserver(taskId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(taskId, observerWrite);
      },
    );
  },
);

/** GET /api/zotero/tasks/:id/stream — Reconnect to a running Zotero task */
zoteroRoute.get(
  "/tasks/:id/stream",
  describeRoute({
    tags: ["Zotero"],
    summary: "重连到 Zotero 任务的 SSE 流",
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
        attachObserver(taskId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(taskId, observerWrite);
      },
    );
  },
);

/** POST /api/zotero/tasks/:id/cancel — Cancel a running Zotero task */
zoteroRoute.post(
  "/tasks/:id/cancel",
  describeRoute({
    tags: ["Zotero"],
    summary: "取消运行中的 Zotero 任务",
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
