import { Hono } from "hono";
import { z } from "zod";
import { describeRoute, validator as zValidator } from "hono-openapi";
import { db } from "@/DB/Client";
import { queries, contexts } from "@/DB/Schema";
import { getCurrentLibraryId } from "@/Services/Library";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { createSseResponse } from "@/Lib/SSE";
import { safeParseAuthors } from "@/Lib/Evidence";
import { queryBodySchema } from "@/Types/Query";
import { eq, desc, and } from "drizzle-orm";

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
    const question = body.question.trim();
    if (question.length === 0) {
      return c.json({ error: "question is required" }, 400);
    }

    const queryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const customPrompt = typeof body.customPrompt === "string" ? body.customPrompt.trim() : undefined;

    return createSseResponse(c, async (write, signal) => {
      const libraryId = getCurrentLibraryId();
      await executeQuery(queryId, question, body.searchMode, body.filters, customPrompt, write, libraryId, signal);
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
      return c.json({ error: "Query not found" }, 404);
    }

    const ctxRows = db.select().from(contexts).where(eq(contexts.queryId, queryId)).all();

    return c.json({
      ...row,
      timings: row.timings !== null ? timingsSchema.parse(JSON.parse(row.timings)) : null,
      references: row.references !== null ? jsonArraySchema.parse(JSON.parse(row.references)) : null,
      candidateTrace: row.candidateTrace !== null ? jsonArraySchema.parse(JSON.parse(row.candidateTrace)) : null,
      contexts: ctxRows.map((ctx) => ({
        ...ctx,
        docAuthors: safeParseAuthors(ctx.docAuthors),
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
