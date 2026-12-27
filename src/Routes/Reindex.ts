import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { type SseWriter, createObserverSseResponse } from "@/Lib/Pipeline/SSE";
import { NotFoundError, ConflictError } from "@/Lib/Errors/ApiError";
import {
  startBackgroundTask,
  attachObserver,
  detachObserver,
  cancelTask,
  isTaskKnown,
  isTaskRunning,
} from "@/Lib/Pipeline/TaskRegistry";
import { runReindex } from "@/Services/Ingestion/ReindexPipeline";
import { initRunMetrics } from "@/Lib/Telemetry/RunAccumulator";
import { reindexSettled } from "@/Services/Telemetry/Runs";

const REINDEX_TASK_ID = "reindex";

export const reindexRoute = new Hono();

/** POST /api/reindex — Start a reindex task (returns SSE progress stream) */
reindexRoute.post(
  "/",
  describeRoute({
    tags: ["Reindex"],
    summary: "启动重索引任务",
    description: "切换 embedding 模型后重新嵌入所有文本。后台运行，返回 SSE 进度流。断开不取消。",
    responses: {
      200: { description: "SSE event stream" },
      409: { description: "重索引已在运行中" },
    },
  }),
  (c) => {
    if (isTaskRunning(REINDEX_TASK_ID)) {
      throw new ConflictError("A reindex task is already running. Cancel it first or wait for completion.");
    }

    initRunMetrics(REINDEX_TASK_ID);
    startBackgroundTask(
      REINDEX_TASK_ID,
      async (write, signal) => {
        write("status", { step: "init", detail: "Reindex started", taskId: REINDEX_TASK_ID });
        await runReindex(write, signal);
      },
      { onSettled: reindexSettled(REINDEX_TASK_ID) },
    );

    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        write("status", { step: "init", detail: "Connected to reindex task", taskId: REINDEX_TASK_ID });
        attachObserver(REINDEX_TASK_ID, write);
      },
      () => {
        if (observerWrite != null) detachObserver(REINDEX_TASK_ID, observerWrite);
      },
    );
  },
);

/** GET /api/reindex/tasks/:id/stream — Reconnect to a running reindex task */
reindexRoute.get(
  "/tasks/:id/stream",
  describeRoute({
    tags: ["Reindex"],
    summary: "重连到重索引任务的 SSE 流",
    responses: {
      200: { description: "SSE event stream" },
      404: { description: "无运行中的重索引任务" },
    },
  }),
  (c) => {
    if (c.req.param("id") !== REINDEX_TASK_ID) throw new NotFoundError("Unknown task ID");
    if (!isTaskKnown(REINDEX_TASK_ID)) throw new NotFoundError("No reindex task running");

    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        attachObserver(REINDEX_TASK_ID, write);
      },
      () => {
        if (observerWrite != null) detachObserver(REINDEX_TASK_ID, observerWrite);
      },
    );
  },
);

/** POST /api/reindex/tasks/:id/cancel — Cancel the running reindex task */
reindexRoute.post(
  "/tasks/:id/cancel",
  describeRoute({
    tags: ["Reindex"],
    summary: "取消运行中的重索引任务",
    responses: {
      204: { description: "已取消" },
      404: { description: "无运行中的重索引任务" },
    },
  }),
  (c) => {
    if (c.req.param("id") !== REINDEX_TASK_ID) throw new NotFoundError("Unknown task ID");
    if (!cancelTask(REINDEX_TASK_ID)) throw new NotFoundError("No reindex task running or already completed");
    return c.body(null, 204);
  },
);
