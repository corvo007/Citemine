# Phase 4: Query 编排 + SSE

> **前置依赖:** Phase 3（Local 检索管线跑通）
> **产出:** POST 查询 → SSE 流式推送 evidence → GET 持久化结果
> **参考:** 设计文档 §4.5（SSE 协议）、§4.9（SSE buffering 约束）

---

## Task 1: SSE Helper

**Files:**
- Create: `src/lib/sse.ts`

**Steps:**

- [ ] **Step 1: SSE 事件格式化 + 流创建**

```typescript
// src/lib/sse.ts
import type { SseEventType } from "@/types/query";

/** 格式化一个 SSE 事件为字符串 */
export function formatSseEvent(event: SseEventType, data: unknown): string {
  const json = JSON.stringify(data);
  return `event: ${event}\ndata: ${json}\n\n`;
}

/**
 * 创建 SSE Response。
 * Bun 模式直接用 ReadableStream；
 * Electron 模式需要 streamSSE() — 见设计文档 §4.9。
 */
export function createSseResponse(
  handler: (write: (event: SseEventType, data: unknown) => void) => Promise<void>,
): Response {
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();

      const write = (event: SseEventType, data: unknown): void => {
        controller.enqueue(encoder.encode(formatSseEvent(event, data)));
      };

      try {
        await handler(write);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        write("error", { message });
      } finally {
        write("done", {});
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Transfer-Encoding": "chunked",
    },
  });
}
```

注意:
- `Transfer-Encoding: chunked` 对 Bun 模式无害，但对 Electron (`@hono/node-server`) 模式必须
- 此实现用于 Bun 模式；Electron 模式需要用 Hono 的 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`

- [ ] **Step 2: 验证编译**

---

## Task 2: 进度追踪

**Files:**
- Modify: `src/types/query.ts` — 追加 QueryProgress 类型

**Steps:**

- [ ] **Step 1: 内存进度 Map**

在 query-executor 中直接用 `Map<string, QueryProgress>` 管理。

```typescript
// 追加到 src/types/query.ts

/** 查询进度（内存中，不持久化） */
export interface QueryProgress {
  queryId: string;
  status: QueryStatus;
  step: string;
  startedAt: number;    // Date.now()
  timings: Record<string, number>;  // 各阶段耗时 ms
}
```

- [ ] **Step 2: 验证编译**

---

## Task 3: Query Executor

**Files:**
- Create: `src/services/query-executor.ts`

**Steps:**

- [ ] **Step 1: 顶层编排逻辑**

```typescript
// src/services/query-executor.ts
import { db } from "@/db/client";
import { queries, contexts, media, queryFilters } from "@/db/schema";
import { planQuery } from "@/services/query-planner";
import { localRetrieval } from "@/services/local-retrieval";
import { rerank } from "@/services/reranker";
import { fuseCandidates } from "@/services/candidate-fusion";
import type {
  CandidateEvidence, QueryFilters, QueryProgress, SseEventType,
} from "@/types/query";
import { eq } from "drizzle-orm";

type SseWriter = (event: SseEventType, data: unknown) => void;

/** 进度追踪（内存） */
const progressMap = new Map<string, QueryProgress>();

export function getProgress(queryId: string): QueryProgress | undefined {
  return progressMap.get(queryId);
}

/** 执行本地模式查询（Phase 5 扩展 online/hybrid） */
export async function executeQuery(
  queryId: string,
  question: string,
  searchMode: "local" | "online" | "hybrid",
  filters: QueryFilters | undefined,
  write: SseWriter,
): Promise<void> {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};

  const progress: QueryProgress = {
    queryId, status: "searching", step: "planning", startedAt, timings,
  };
  progressMap.set(queryId, progress);

  // 写入 queries 表（status=searching）
  db.insert(queries).values({
    id: queryId,
    question,
    searchMode,
    status: "searching",
  }).run();

  // 写入过滤条件（如果有）
  if (filters !== undefined) {
    db.insert(queryFilters).values({ queryId, ...filters }).run();
  }

  try {
    // ① Query Planning
    write("status", { step: "planning", detail: "Generating query variants", elapsedMs: elapsed(startedAt) });
    const t0 = Date.now();
    const plan = await planQuery(question);
    timings["planning"] = Date.now() - t0;

    // ② Local Retrieval (FTS + ANN + RRF)
    write("status", { step: "retrieval", detail: "Searching local library", elapsedMs: elapsed(startedAt) });
    progress.step = "retrieval";
    const t1 = Date.now();
    const localCandidates = await localRetrieval(plan, filters);
    timings["retrieval"] = Date.now() - t1;

    // ③ Rerank
    write("status", { step: "reranking", detail: `Reranking ${localCandidates.length} candidates`, elapsedMs: elapsed(startedAt) });
    progress.step = "reranking";
    const t2 = Date.now();
    const reranked = await rerank(question, localCandidates);
    timings["reranking"] = Date.now() - t2;

    // ④ Fuse (Phase 3 只有 local，直接传递)
    const topK = fuseCandidates(reranked);

    // ⑤ 构建 Evidence + SSE 推送
    write("status", { step: "evidence", detail: "Building evidence", elapsedMs: elapsed(startedAt) });
    progress.step = "evidence";

    for (const candidate of topK) {
      const contextId = `ctx-${candidate.objectId}`;

      // 持久化到 contexts 表
      db.insert(contexts).values({
        queryId,
        id: contextId,
        summary: candidate.content.slice(0, 500),
        score: Math.round((candidate.rerankScore ?? candidate.rrfScore) * 10000),
        sourceText: candidate.content,
        // doc 元数据后续从 works 表补充
      }).run();

      // SSE 推送 evidence 事件
      write("evidence", {
        contextId,
        summary: candidate.content.slice(0, 500),
        score: candidate.rerankScore ?? candidate.rrfScore,
        sourceText: candidate.content,
        docTitle: null, // TODO: 从 works 表补充
        media: [],
      });
    }

    // ⑥ Answer 生成（Phase 6 实现，当前跳过）
    write("status", { step: "answering", detail: "Answer generation not yet implemented", elapsedMs: elapsed(startedAt) });

    // 更新查询状态
    timings["total"] = Date.now() - startedAt;
    db.update(queries).set({
      status: "done",
      timings: JSON.stringify(timings),
      duration: timings["total"] / 1000,
      candidateTrace: JSON.stringify(topK.map((c) => ({
        objectId: c.objectId, strategy: c.strategy,
        rrfScore: c.rrfScore, rerankScore: c.rerankScore,
      }))),
      completedAt: new Date().toISOString(),
    }).where(eq(queries.id, queryId)).run();

    progress.status = "done";

  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    db.update(queries).set({
      status: "error",
      errorMessage: message,
    }).where(eq(queries.id, queryId)).run();

    progress.status = "error";
    throw err;  // 让 SSE handler 发送 error 事件
  } finally {
    // 延迟清理进度（允许客户端查询最终状态）
    setTimeout(() => progressMap.delete(queryId), 60_000);
  }
}

function elapsed(startedAt: number): number {
  return Date.now() - startedAt;
}
```

注意:
- 当前 ≤ 300 行，如果 Phase 5 加入 online/hybrid 后超过，需要拆分
- Answer 生成在 Phase 6 补充
- contexts 表的 doc 元数据后续从 works 表 JOIN 填充

- [ ] **Step 2: 验证编译**

---

## Task 4: Queries Route

**Files:**
- Create: `src/routes/queries.ts`
- Create: `src/routes/media.ts`
- Modify: `src/app.ts` — 注册路由

**Steps:**

- [ ] **Step 1: routes/queries.ts — POST + GET + SSE**

```typescript
// src/routes/queries.ts
import { Hono } from "hono";
import { db } from "@/db/client";
import { queries, contexts } from "@/db/schema";
import { executeQuery, getProgress } from "@/services/query-executor";
import { createSseResponse } from "@/lib/sse";
import { eq } from "drizzle-orm";

export const queriesRoute = new Hono();

// POST /api/queries — 创建查询（异步执行，返回 202）
queriesRoute.post("/", async (c) => {
  const body = (await c.req.json()) as {
    question: string;
    searchMode?: string;
    filters?: Record<string, unknown>;
  };

  if (typeof body.question !== "string" || body.question.trim().length === 0) {
    return c.json({ error: "question is required" }, 400);
  }

  const queryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const searchMode = body.searchMode === "online" ? "online"
    : body.searchMode === "hybrid" ? "hybrid" : "local";

  // 返回 202 + SSE stream URL
  // 同时在后台启动查询执行
  const streamUrl = `/api/queries/${queryId}/stream`;

  return c.json({ queryId, streamUrl }, 202);
});

// GET /api/queries/:id/stream — SSE 流
queriesRoute.get("/:id/stream", (c) => {
  const queryId = c.req.param("id");

  return createSseResponse(async (write) => {
    // 从 POST body 恢复参数（简化处理：从 queries 表读取或从 pending map 读取）
    // 实际实现中 POST 会把参数暂存，stream 端读取后执行
    const row = db.select().from(queries).where(eq(queries.id, queryId)).get();

    if (row !== undefined && row.status === "done") {
      // 已完成，直接发送结果
      write("done", {});
      return;
    }

    // 执行查询（这里是简化路径 — 实际需要 POST 先暂存参数）
    // Phase 4 的临时方案：POST 和 stream 合并处理
    // TODO: 分离 POST 创建 + stream 消费
  });
});

// GET /api/queries/:id — 获取查询结果
queriesRoute.get("/:id", (c) => {
  const queryId = c.req.param("id");
  const row = db.select().from(queries).where(eq(queries.id, queryId)).get();

  if (row === undefined) {
    return c.json({ error: "Query not found" }, 404);
  }

  const ctxRows = db.select().from(contexts).where(eq(contexts.queryId, queryId)).all();

  return c.json({
    ...row,
    timings: row.timings !== null ? JSON.parse(row.timings) : null,
    references: row.references !== null ? JSON.parse(row.references) : null,
    candidateTrace: row.candidateTrace !== null ? JSON.parse(row.candidateTrace) : null,
    contexts: ctxRows,
  });
});

// GET /api/queries — 列出所有查询
queriesRoute.get("/", (c) => {
  const rows = db.select().from(queries).all();
  return c.json(rows);
});
```

- [ ] **Step 2: routes/media.ts**

```typescript
// src/routes/media.ts
import { Hono } from "hono";
import { db } from "@/db/client";
import { media } from "@/db/schema";
import { eq } from "drizzle-orm";

export const mediaRoute = new Hono();

mediaRoute.get("/:id", (c) => {
  const mediaId = parseInt(c.req.param("id"), 10);
  const row = db.select().from(media).where(eq(media.id, mediaId)).get();

  if (row === undefined) {
    return c.json({ error: "Media not found" }, 404);
  }

  if (row.filePath !== null) {
    // 返回文件
    const file = Bun.file(`data/media/${row.filePath}`);
    return new Response(file);
  }

  return c.json(row);
});
```

- [ ] **Step 3: 在 app.ts 注册路由**

```typescript
import { queriesRoute } from "@/routes/queries";
import { mediaRoute } from "@/routes/media";
app.route("/api/queries", queriesRoute);
app.route("/api/media", mediaRoute);
```

- [ ] **Step 4: 验证编译**

---

## Task 5: 端到端验证

**Steps:**

- [ ] **Step 1: 确保 Phase 2 数据存在 + 外部服务运行**

- [ ] **Step 2: 提交查询**

```bash
curl -X POST http://localhost:3000/api/queries \
  -H "Content-Type: application/json" \
  -d '{"question": "What methods are used for table extraction?", "searchMode": "local"}'
# 期望: 202 + {"queryId":"q-...","streamUrl":"/api/queries/q-.../stream"}
```

- [ ] **Step 3: 连接 SSE 流**

```bash
curl -N http://localhost:3000/api/queries/{queryId}/stream
# 期望: 收到 status → evidence → done 事件
```

- [ ] **Step 4: 获取持久化结果**

```bash
curl http://localhost:3000/api/queries/{queryId}
# 期望: JSON 包含 status=done, contexts[], timings
```

---

## Phase 4 完成标准

- [ ] `bun run typecheck` 零错误
- [ ] `bun run lint` 零警告
- [ ] POST 查询返回 202
- [ ] SSE 流推送 status + evidence 事件
- [ ] evidence 事件先于 answer（answer 当前跳过）
- [ ] GET 查询返回持久化结果 + contexts
- [ ] timings 记录各阶段耗时
