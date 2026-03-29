import { z } from "zod";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { getCurrentLibraryId } from "@/Services/Library";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { insertQuery, listQueries, getQueryWithContexts } from "@/Services/Query/QueryRepository";
import { deepResearchExecute, getUserInteraction } from "@/Services/Query/DeepResearch/Orchestrator";
import { createSseResponse } from "@/Lib/SSE";
import { NotFoundError } from "@/Lib/ApiError";
import { queryBodySchema } from "@/Types/Query";
import { askUserResponseSchema } from "@/Types/DeepResearch";
import { getDrEvents } from "@/Services/Query/DeepResearch/DrEventRepository";

export const queriesRoute = new Hono();

/**
 * POST /api/queries — Create and execute a query, returning SSE stream.
 *
 * The query executes within the SSE response: the client receives
 * status → evidence → done events in real-time.
 */
queriesRoute.post(
  "/",
  describeRoute({
    tags: ["Queries"],
    summary: "创建查询并返回 SSE 流",
    description: [
      "返回 `text/event-stream` 响应，事件类型：",
      "- `status`：进度更新（step + detail + elapsedMs）",
      "- `evidence`：检索到的证据条目",
      "- `answer_delta`：流式回答增量",
      "- `answer`：完整回答",
      "- `error`：错误信息",
      "- `done`：流结束",
    ].join("\n"),
    responses: {
      200: {
        description: "SSE event stream",
        content: { "text/event-stream": {} },
      },
    },
  }),
  zValidator("json", queryBodySchema),
  async (c) => {
    const body = c.req.valid("json");

    const queryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Snapshot libraryId and persist query row BEFORE entering the SSE stream.
    // This closes the race window with switchLibrary: once the row exists with
    // status "queued", switchLibrary's transaction will see it and block the switch.
    const libraryId = getCurrentLibraryId();
    insertQuery(queryId, body.question, body.searchMode, libraryId);

    return createSseResponse(c, async (write, signal) => {
      if (body.searchMode === "deep_research") {
        await deepResearchExecute(queryId, body.question, body.filters, write, signal);
      } else {
        await executeQuery(
          queryId,
          body.question,
          body.searchMode,
          body.filters,
          body.customPrompt,
          write,
          libraryId,
          signal,
        );
      }
    });
  },
);

/** GET /api/queries/:id — Retrieve persisted query result */
queriesRoute.get(
  "/:id",
  describeRoute({
    tags: ["Queries"],
    summary: "获取已完成的查询结果",
    responses: {
      200: { description: "查询记录 + contexts" },
      404: { description: "查询不存在" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const result = getQueryWithContexts(queryId, getCurrentLibraryId());

    if (result === null) {
      throw new NotFoundError(`Query not found: ${queryId}`);
    }

    return c.json(result);
  },
);

/** GET /api/queries — List recent queries */
queriesRoute.get(
  "/",
  describeRoute({
    tags: ["Queries"],
    summary: "列出最近 50 条查询",
    responses: { 200: { description: "按 createdAt 降序排列的查询列表" } },
  }),
  (c) => {
    return c.json(listQueries(getCurrentLibraryId()));
  },
);

/** GET /api/queries/:id/events — Fetch DR event log (incremental polling) */
queriesRoute.get(
  "/:id/events",
  describeRoute({
    tags: ["Queries"],
    summary: "获取 Deep Research 事件日志（支持增量拉取）",
    responses: { 200: { description: "按 seq 排序的事件数组" } },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const afterSeq = Number(c.req.query("after") ?? 0);
    const events = getDrEvents(queryId, afterSeq > 0 ? afterSeq : undefined);
    return c.json(events);
  },
);

/** POST /api/queries/:id/respond — Submit user response to a DR ask_user interaction */
const respondBodySchema = z.object({
  interactionId: z.string().min(1),
  response: askUserResponseSchema,
});

queriesRoute.post(
  "/:id/respond",
  describeRoute({
    tags: ["Queries"],
    summary: "提交 Deep Research ask_user 交互的用户回复",
    responses: {
      204: { description: "回复已提交" },
      404: { description: "交互不存在或已超时" },
    },
  }),
  zValidator("json", respondBodySchema),
  (c) => {
    const queryId = c.req.param("id");
    const body = c.req.valid("json");
    const registry = getUserInteraction(queryId);
    if (registry == null) throw new NotFoundError(`No active DR session for query ${queryId}`);
    const matched = registry.submitResponse(body.interactionId, body.response);
    if (!matched) throw new NotFoundError(`Interaction ${body.interactionId} not found or already resolved`);
    return c.body(null, 204);
  },
);
