import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import { createObserverSseResponse, type SseWriter } from "@/Lib/Pipeline/SSE";
import { startBackgroundTask, isTaskRunning, attachObserver, detachObserver } from "@/Lib/Pipeline/TaskRegistry";
import { getQueryStatus } from "@/Services/Query/QueryRepository";
import { explainSavedPassages, explainTaskId } from "@/Services/Query/RunRationale";
import { initRunMetrics } from "@/Lib/Telemetry/RunAccumulator";
import { explainSettled } from "@/Services/Telemetry/Runs";
import { explainQueryBodySchema } from "@/Types/Query";

export const queryExplainRoute = new Hono();

/**
 * POST /api/queries/:id/explain — Stage 2 on-demand relevance explanation for unread or unexplained passages.
 * Deduplicated per `(queryId, scope)` via TaskRegistry; disconnecting SSE does not abort persistence.
 */
queryExplainRoute.post(
  "/:id/explain",
  describeRoute({
    tags: ["Queries"],
    summary: "按需为未提供给回答（或尚无说明）的证据段落生成相关性说明（SSE）",
    responses: {
      200: { description: "SSE event stream (evidence_rationale / done)", content: { "text/event-stream": {} } },
      404: { description: "查询不存在" },
    },
  }),
  zValidator("json", explainQueryBodySchema),
  (c) => {
    const queryId = c.req.param("id");
    const { scope } = c.req.valid("json");
    const status = getQueryStatus(queryId);
    if (status == null) throw new NotFoundError(`Query not found: ${queryId}`);

    const taskId = explainTaskId(queryId, scope);
    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (observer) => {
        observerWrite = observer;
        if (isTaskRunning(taskId)) {
          attachObserver(taskId, observer);
          return;
        }
        initRunMetrics(taskId);
        startBackgroundTask(taskId, (write, signal) => explainSavedPassages({ queryId, scope, write, signal }), {
          observer,
          buffer: true,
          onSettled: explainSettled(queryId, scope, taskId),
        });
      },
      () => {
        if (observerWrite != null) detachObserver(taskId, observerWrite);
      },
    );
  },
);
