import { Hono } from "hono";
import { listLibraries } from "@/Services/Library/Management";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { getCurrentLibraryId } from "@/Services/Library";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { runNamed } from "@/Services/Query/QueryTitle";
import {
  clearQueryResults,
  insertQuery,
  listQueries,
  getQueryWithContexts,
  getQueryStatus,
} from "@/Services/Query/QueryRepository";
import { deleteFollowUpsAfter, listFollowUps } from "@/Services/Query/FollowUp/FollowUpRepository";
import {
  deepResearchExecute,
  getUserInteraction,
  resumeDeepResearch,
} from "@/Services/Query/DeepResearch/Orchestrator";
import { type SseWriter, createObserverSseResponse } from "@/Lib/Pipeline/SSE";
import { BadRequestError, ConflictError, NotFoundError } from "@/Lib/ApiError";
import {
  queryBodySchema,
  queryStatusSchema,
  searchModeSchema,
  sseEventTypeSchema,
  type QueryPlan,
} from "@/Types/Query";
import type { RecentQuery } from "@/Types/Api";
import { respondBodySchema } from "@/Types/DeepResearch";
import { getDrEvents } from "@/Services/Query/DeepResearch/DrEventRepository";
import {
  startBackgroundTask,
  attachObserver,
  detachObserver,
  cancelTask,
  isTaskRunning,
} from "@/Lib/Pipeline/TaskRegistry";
import { mcpSearchOnlineSchema, mcpSearchLibrarySchema } from "@/Types/MCP";
import { searchOnly, cacheCandidates } from "@/Services/Library/Operations";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { buildRetrieveResults } from "@/Services/Query/RetrievalResults";
import { checkHealth } from "@/Lib/ServiceHealth";
import { sqliteUtcMs } from "@/Lib/SqliteTime";
import { log } from "@/Lib/Logger";

export const queriesRoute = new Hono();

/**
 * POST /api/queries — Create and execute a query, returning SSE stream.
 *
 * The query runs in the background (decoupled from the SSE connection).
 * Refreshing the page does NOT cancel the query — use POST /:id/cancel instead.
 * The client receives events via SSE as an observer and can reconnect via GET /:id/stream.
 */
queriesRoute.post(
  "/",
  describeRoute({
    tags: ["Queries"],
    summary: "创建查询并返回 SSE 流",
    description: [
      "启动后台查询任务，返回 `text/event-stream` 观察流。",
      "断开连接不会取消任务——用 POST /:id/cancel 显式取消。",
      "断开后可通过 GET /:id/stream 重连。",
      "",
      "事件类型：",
      "- `status`：进度更新（step + detail + elapsedMs）",
      "- `title`：由问题生成的运行标题（与检索并行，失败时不发）",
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

    // Snapshot the scope and persist the query row BEFORE starting the task.
    // libraryId null = every library (the row then stores where online papers are ingested);
    // omitted = the daemon's current library, for CLI and MCP callers.
    const scopeAll = body.libraryId === null;
    const libraryId =
      body.libraryId ?? (scopeAll ? (body.ingestLibraryId ?? getCurrentLibraryId()) : getCurrentLibraryId());
    const scopeLibraryIds = scopeAll ? listLibraries().map((library) => library.id) : undefined;
    insertQuery(queryId, body.question, body.searchMode, libraryId, scopeAll ? "all" : "library");

    // Start the task in the background — it runs independently of this SSE connection
    startBackgroundTask(queryId, (write, signal) =>
      runNamed(queryId, body.question, write, signal, async () => {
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
            body.listOnly,
            body.fresh,
            scopeLibraryIds,
          );
        }
      }),
    );

    // Return SSE as the first observer — send queryId so client knows what to reconnect to
    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        write("status", { step: "init", detail: "Query started", queryId });
        attachObserver(queryId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(queryId, observerWrite);
      },
    );
  },
);

/** GET /api/queries/:id — Retrieve persisted query result */
queriesRoute.get(
  "/:id",
  describeRoute({
    tags: ["Queries"],
    summary: "获取已完成的查询结果",
    responses: {
      200: { description: "查询记录 + contexts + 运行状态" },
      404: { description: "查询不存在" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const result = getQueryWithContexts(queryId);

    if (result === null) {
      throw new NotFoundError(`Query not found: ${queryId}`);
    }

    // Include whether the task is still running (for frontend reconnection decision)
    return c.json({ ...result, isRunning: isTaskRunning(queryId) });
  },
);

/** GET /api/queries — List recent queries */
queriesRoute.get(
  "/",
  describeRoute({
    tags: ["Queries"],
    summary: "列出最近 50 条查询（含运行状态）",
    responses: { 200: { description: "按 createdAt 降序排列的查询列表" } },
  }),
  (c) => {
    const libraryId = c.req.query("libraryId");
    const queries = listQueries(libraryId ?? undefined);
    // Annotate each query with whether it's still running in memory
    const payload: RecentQuery[] = queries.map((q) => ({
      ...q,
      searchMode: searchModeSchema.parse(q.searchMode),
      libraryScope: q.libraryScope === "all" ? "all" : "library",
      status: queryStatusSchema.parse(q.status),
      isRunning: isTaskRunning(q.id),
    }));
    return c.json(payload);
  },
);

/**
 * GET /api/queries/:id/stream — Reconnect to a running query's SSE stream.
 *
 * This is the key endpoint for page-refresh resilience:
 * 1. Replays persisted state from the database (evidence, DR events, partial answer)
 * 2. Attaches as a live observer if the task is still running
 * 3. If the task is already done, sends the final result + done event
 *
 * Client flow on page load:
 * - GET /api/queries → find query with isRunning=true
 * - Open EventSource to GET /api/queries/:id/stream → seamless reconnection
 */
queriesRoute.get(
  "/:id/stream",
  describeRoute({
    tags: ["Queries"],
    summary: "重连到进行中的查询 SSE 流",
    description: [
      "重放数据库中已持久化的状态，然后附加为实时观察者。",
      "如果任务已完成，直接返回最终结果 + done 事件。",
      "支持 ?after=<seq> 参数用于 DR 事件增量拉取。",
    ].join("\n"),
    responses: {
      200: {
        description: "SSE event stream (replay + live)",
        content: { "text/event-stream": {} },
      },
      404: { description: "查询不存在" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const afterSeq = Number(c.req.query("after") ?? 0);
    // Verify query exists
    const queryStatus = getQueryStatus(queryId);
    if (queryStatus == null) throw new NotFoundError(`Query not found: ${queryId}`);

    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      async (write) => {
        observerWrite = write;

        // ① Replay persisted state from database
        await replayFromDatabase(queryId, queryStatus, afterSeq, write);

        // ② Attach as live observer if the task is still running.
        // replayBuffer=false: replayFromDatabase already replayed the authoritative persisted
        // state (evidence + full answer + DR events). Re-replaying the ring buffer would
        // re-emit every buffered answer_delta as replay:true and collapse the answer.
        if (isTaskRunning(queryId)) {
          attachObserver(queryId, write, 0, false);
        } else {
          // Task is not running — surface the real terminal state so a failed or
          // cancelled query does not render as a successful "done" (green).
          if (queryStatus.status === "error") {
            await write("error", queryStatus.errorMessage != null ? { message: queryStatus.errorMessage } : {});
          } else if (queryStatus.status === "cancelled") {
            // Carry the cancellation reason (e.g. "Server restarted") so the client can tell an
            // interrupted run apart from a user-initiated cancel; without one the client words it.
            await write("status", {
              step: "cancelled",
              detail: queryStatus.errorMessage ?? "",
              reason: queryStatus.errorMessage ?? null,
            });
            await write("done", {});
          } else {
            await write("done", {});
          }
        }
      },
      () => {
        if (observerWrite != null) detachObserver(queryId, observerWrite);
      },
    );
  },
);

/**
 * POST /api/queries/:id/cancel — Explicitly cancel a running query.
 *
 * This is the only way to cancel a query. Disconnecting SSE does NOT cancel.
 */
queriesRoute.post(
  "/:id/cancel",
  describeRoute({
    tags: ["Queries"],
    summary: "取消运行中的查询",
    responses: {
      204: { description: "已取消" },
      404: { description: "查询不存在或已完成" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const cancelled = cancelTask(queryId);
    if (!cancelled) throw new NotFoundError(`Query not found or already completed: ${queryId}`);
    return c.body(null, 204);
  },
);

/**
 * POST /api/queries/:id/resume — Continue a failed Deep Research run after its last completed
 * stage. Runs in the background like the original query; reconnect to /:id/stream to observe it.
 */
queriesRoute.post(
  "/:id/resume",
  describeRoute({
    tags: ["Queries"],
    summary: "从上次完成的阶段继续失败的 Deep Research",
    responses: {
      202: { description: "已在后台继续" },
      400: { description: "没有可继续的阶段，或查询仍在运行" },
      404: { description: "查询不存在" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const status = getQueryStatus(queryId);
    if (status == null) throw new NotFoundError(`Query not found: ${queryId}`);
    if (status.searchMode !== "deep_research") throw new BadRequestError("Only Deep Research runs can be resumed");
    if (isTaskRunning(queryId)) throw new BadRequestError("This run is still running");
    startBackgroundTask(queryId, (write, signal) => resumeDeepResearch(queryId, write, signal));
    return c.json({ queryId }, 202);
  },
);

/**
 * POST /api/queries/:id/regenerate — Run a quick search again in place: same question, mode and scope,
 * same id. Its evidence, answer and follow-ups are replaced (the follow-ups were asked on the old answer).
 * The response is an SSE observer, as for POST /.
 */
queriesRoute.post(
  "/:id/regenerate",
  describeRoute({
    tags: ["Queries"],
    summary: "原地重新生成快搜（同一问题、模式与范围），清除原证据、回答与追问",
    responses: {
      200: { description: "SSE event stream", content: { "text/event-stream": {} } },
      400: { description: "Deep Research 不支持，或查询仍在运行" },
      404: { description: "查询不存在" },
      409: { description: "这次运行有追问在进行" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const query = getQueryWithContexts(queryId);
    if (query == null) throw new NotFoundError(`Query not found: ${queryId}`);
    const searchMode = searchModeSchema.parse(query.searchMode);
    if (searchMode === "deep_research") throw new BadRequestError("A Deep Research run is not regenerated in place");
    if (isTaskRunning(queryId)) throw new BadRequestError("This run is still running");
    if (listFollowUps(queryId).some((turn) => isTaskRunning(turn.id))) {
      throw new ConflictError("A follow-up on this run is still running");
    }

    deleteFollowUpsAfter(queryId, 0);
    clearQueryResults(queryId);
    const scopeLibraryIds = query.libraryScope === "all" ? listLibraries().map((library) => library.id) : undefined;
    // The question is unchanged, so a named run keeps its title; one from before titles is named now.
    startBackgroundTask(queryId, (write, signal) => {
      const run = () =>
        executeQuery(
          queryId,
          query.question,
          searchMode,
          undefined,
          undefined,
          write,
          query.libraryId,
          signal,
          false,
          false,
          scopeLibraryIds,
        );
      return query.title == null ? runNamed(queryId, query.question, write, signal, run) : run();
    });

    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        write("status", { step: "init", detail: "Query started", queryId });
        attachObserver(queryId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(queryId, observerWrite);
      },
    );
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

// ── Reconnection replay helper ────────────────────────────────

/**
 * Replay persisted state from the database to a reconnecting SSE observer.
 *
 * Sends: status (current phase) → evidence (contexts) → partial answer → DR events.
 * The client sees the same event types as the original stream.
 */
async function replayFromDatabase(
  queryId: string,
  queryStatus: { status: string | null; answer: string | null; searchMode: string | null; errorMessage: string | null },
  afterSeq: number,
  write: SseWriter,
): Promise<void> {
  // Current status
  await write("status", { step: "reconnected", detail: `Rejoined: ${queryStatus.status}`, queryId });

  // Replay evidence (contexts from DB)
  const result = getQueryWithContexts(queryId);
  if (result != null) {
    if (result.title != null) await write("title", { queryId, title: result.title, replay: true });
    for (const ctx of result.contexts) {
      await write("evidence", {
        contextId: ctx.id,
        rank: ctx.rank,
        paperId: ctx.paperId,
        summary: ctx.summary,
        section: ctx.section ?? null,
        score: ctx.score / 10000,
        rrfScore: ctx.rrfScore ?? null,
        rerankScore: ctx.rerankScore ?? null,
        strategy: ctx.strategy ?? null,
        sourceText: ctx.sourceText,
        objectType: ctx.objectType,
        pageNum: ctx.pageNum ?? null,
        docTitle: ctx.docTitle,
        docAuthors: ctx.docAuthors,
        docYear: ctx.docYear,
        docJournal: ctx.docJournal ?? null,
        docDoi: ctx.docDoi ?? null,
        docQuartile: ctx.docQuartile,
        sourceQuality: ctx.docSourceQuality ?? null,
        citationCount: ctx.docCitationCount ?? null,
        fullTextAvailable: ctx.fullTextAvailable === 1,
        pdfUrl: ctx.pdfUrl,
        fulltextSource: ctx.fulltextSource,
        externalUrl: ctx.externalUrl,
        media: ctx.media,
        replay: true,
      });
    }

    // Replay partial or complete answer
    // replay: true tells the frontend to REPLACE its buffer, not append
    if (result.answer != null && result.answer.length > 0) {
      await write("answer_delta", { text: result.answer, replay: true });
      if (queryStatus.status === "done") {
        await write("answer", { text: result.answer });
      }
    }
  }

  // Replay DR events (for deep_research queries)
  if (queryStatus.searchMode === "deep_research") {
    const events = getDrEvents(queryId, afterSeq > 0 ? afterSeq : undefined);
    for (const evt of events) {
      const eventType = sseEventTypeSchema.safeParse(evt.eventType);
      if (!eventType.success) {
        log.warn(
          { module: "Queries" },
          `Skipping stored DR event with unknown type "${evt.eventType}" (seq ${evt.seq})`,
        );
        continue;
      }
      // `at` is when the event happened, as the live stream sends it: the client times the run from it.
      const at = evt.createdAt != null ? sqliteUtcMs(evt.createdAt) : null;
      try {
        await write(eventType.data, {
          ...JSON.parse(evt.data),
          seq: evt.seq,
          ...(at != null ? { at } : {}),
          replay: true,
        });
      } catch (err) {
        log.warn({ module: "Queries" }, `Skipping malformed DR event seq ${evt.seq}: ${(err as Error).message}`);
      }
    }
  }
}

/** POST /api/queries/:id/respond — Submit user response to a DR ask_user interaction */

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

// ── Atomic search endpoints (MCP + frontend) ─────────────────

/** POST /api/queries/search/online — multi-source search, returns ranked candidates */
queriesRoute.post(
  "/search/online",
  describeRoute({
    tags: ["Search"],
    summary: "Search academic databases (no LLM planning, no answer generation)",
    responses: {
      200: { description: "Ranked candidate papers" },
    },
  }),
  zValidator("json", mcpSearchOnlineSchema),
  async (c) => {
    const body = c.req.valid("json");
    const plan: QueryPlan = {
      originalQuestion: body.queries[0] ?? "",
      cleanedQuestion: body.queries[0] ?? "",
      rewrites: body.queries,
      keyphrases: body.queries,
      keywords: [],
      queryIntent: "survey",
    };
    const degradations: string[] = [];
    const papers = await searchOnly(plan, {
      maxResults: body.maxResults ?? 40,
      sources: body.sources,
      filters: body.filters,
      signal: c.req.raw.signal,
      onDegradation: (notice) => degradations.push(notice.message),
    });
    const cached = cacheCandidates(papers);
    const candidates = [...cached.entries()].map(([candidateId, p]) => ({
      candidateId,
      doi: p.doi,
      s2Id: p.s2Id,
      pmid: p.pmid ?? null,
      title: p.title,
      authors: p.authors,
      journal: p.journal,
      year: p.year,
      citationCount: p.citationCount,
      impactFactor: p.quality?.impactFactor ?? null,
      quartile: p.quality?.sciQuartile ?? null,
      isOpenAccess: p.isOpenAccess ?? false,
      isRetracted: p.isRetracted ?? false,
      abstract: p.abstract,
    }));
    return c.json({
      candidates,
      diagnostics: degradations.length > 0 ? degradations : undefined,
    });
  },
);

/** POST /api/queries/search/library — FTS+ANN hybrid retrieval */
queriesRoute.post(
  "/search/library",
  describeRoute({
    tags: ["Search"],
    summary: "Search within the paper library (FTS + ANN hybrid)",
    responses: {
      200: { description: "Evidence passages ranked by relevance" },
    },
  }),
  zValidator("json", mcpSearchLibrarySchema),
  async (c) => {
    checkHealth("embedding");
    const body = c.req.valid("json");
    const libraryId = body.libraryId ?? getCurrentLibraryId();
    const plan: QueryPlan = {
      originalQuestion: body.query,
      cleanedQuestion: body.query,
      rewrites: [body.query],
      keyphrases: [body.query],
      keywords: [],
      queryIntent: "factual",
    };
    const candidates = await localRetrieval(plan, {
      libraryIds: [libraryId],
      paperIds: body.paperIds,
      topK: body.topK,
      filters: body.filters,
      signal: c.req.raw.signal,
      rerank: true,
    });
    const results = buildRetrieveResults(candidates, c.req.raw.signal);
    return c.json({ results });
  },
);
