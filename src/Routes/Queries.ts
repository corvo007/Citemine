import { Hono } from "hono";
import { z } from "zod";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { db } from "@/DB/Client";
import { queries, contexts, media } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { deepResearchExecute, getUserInteraction } from "@/Services/Query/DeepResearch/Orchestrator";
import { createSseResponse } from "@/Lib/SSE";
import { safeParseAuthors } from "@/Lib/Evidence";
import { NotFoundError } from "@/Lib/ApiError";
import { queryBodySchema } from "@/Types/Query";
import { askUserResponseSchema } from "@/Types/DeepResearch";
import { eq, desc, and, asc } from "drizzle-orm";

const timingsSchema = z.record(z.string(), z.number());
const jsonArraySchema = z.array(z.unknown());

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
    db.insert(queries)
      .values({ id: queryId, question: body.question, searchMode: body.searchMode, libraryId, status: "queued" })
      .run();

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
    const row = db
      .select()
      .from(queries)
      .where(and(eq(queries.id, queryId), eq(queries.libraryId, getCurrentLibraryId())))
      .get();

    if (row === undefined) {
      throw new NotFoundError(`Query not found: ${queryId}`);
    }

    const ctxRows = db.select().from(contexts).where(eq(contexts.queryId, queryId)).orderBy(asc(contexts.rank)).all();

    // Load media entries for all contexts in this query
    const mediaRows = db.select().from(media).where(eq(media.queryId, queryId)).all();
    const mediaByCtx = new Map<string, typeof mediaRows>();
    for (const m of mediaRows) {
      const arr = mediaByCtx.get(m.contextId) ?? [];
      arr.push(m);
      mediaByCtx.set(m.contextId, arr);
    }

    return c.json({
      ...row,
      timings: row.timings !== null ? timingsSchema.parse(JSON.parse(row.timings)) : null,
      references: row.references !== null ? jsonArraySchema.parse(JSON.parse(row.references)) : null,
      candidateTrace: row.candidateTrace !== null ? jsonArraySchema.parse(JSON.parse(row.candidateTrace)) : null,
      contexts: ctxRows.map((ctx) => ({
        ...ctx,
        docAuthors: safeParseAuthors(ctx.docAuthors),
        media: (mediaByCtx.get(ctx.id) ?? []).map((m) => ({
          mediaType: m.mediaType,
          filePath: m.filePath,
          tableMarkdown: m.tableMarkdown,
          description: m.description,
        })),
      })),
    });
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
    const rows = db
      .select()
      .from(queries)
      .where(eq(queries.libraryId, getCurrentLibraryId()))
      .orderBy(desc(queries.createdAt))
      .limit(50)
      .all();
    return c.json(rows);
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
