import { Hono } from "hono";
import { getLibrary } from "@/Services/Library/Libraries";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { clearCachedQuestionAnalysis, explainTaskId } from "@/Services/Query/RunRationale";
import { preflightRun } from "@/Services/Preflight";
import { runNamed } from "@/Services/Query/QueryTitle";
import { queryRunSettled, reportQueryStarted } from "@/Services/Telemetry/Runs";
import { clientKind } from "@/Lib/Server/RequestLogger";
import { clearQueryResults, insertQuery, getQueryWithContexts, getQueryStatus } from "@/Services/Query/QueryRepository";
import { deleteFollowUpsAfter, listFollowUps } from "@/Services/Query/FollowUp/FollowUpRepository";
import { deepResearchExecute, drResumeRefusal, resumeDeepResearch } from "@/Services/Query/DeepResearch/Orchestrator";
import { getUserInteraction } from "@/Services/Query/DeepResearch/UserCheckpoint";
import { type SseWriter, createObserverSseResponse } from "@/Lib/Pipeline/SSE";
import { BadRequestError, ConflictError, NotFoundError } from "@/Lib/Errors/ApiError";
import { discourseModel } from "@/Providers/Discourse/DiscourseModel";
import { queryBodySchema, searchModeSchema, type QueryPlan } from "@/Types/Query";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { queryHistoryRoute } from "@/Routes/QueryHistory";
import { respondBodySchema } from "@/Types/DrTools";
import { getDrEvents } from "@/Services/Query/DeepResearch/DrEventRepository";
import { clearFeedback } from "@/Services/Feedback/FeedbackRepository";
import {
  startBackgroundTask,
  attachObserver,
  detachObserver,
  cancelTask,
  isTaskRunning,
} from "@/Lib/Pipeline/TaskRegistry";
import { mcpSearchOnlineSchema, mcpSearchLibrarySchema } from "@/Types/MCP";
import { searchOnly } from "@/Services/Online/CandidateSearch";
import { cacheCandidates } from "@/Services/Online/CandidateStore";
import { checkRequestedSources } from "@/Services/Online/SearchDispatch";
import { findCorpusMatches } from "@/Services/Library/CorpusMatches";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { capPerWork } from "@/Lib/Query/CandidateFusion";
import { buildRetrieveResults } from "@/Services/Query/RetrievalResults";
import { checkHealth } from "@/Lib/Errors/ServiceHealth";
import { getSettings } from "@/Services/Settings";
import { dedupeQueries } from "@/Lib/Query/OnlineRankScoring";
import { buildQueryReplay } from "@/Services/Query/Replay";
import { queryStreamParamsSchema } from "@/Types/QueryReplay";

export const queriesRoute = new Hono();
queriesRoute.route("/", queryHistoryRoute);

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
      "- `evidence_rationale_notice`：只列证据没有生成或没生成全相关性说明（总结角色未配置 / 有批次失败），随运行保存",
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
      400: {
        description: "运行缺设置（details.problems 逐项列出：角色没有模型、服务不全、来源全关等）；运行不会创建",
      },
    },
  }),
  zValidator("json", queryBodySchema),
  async (c) => {
    const body = c.req.valid("json");

    const queryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Snapshot the scope and persist the query row BEFORE starting the task. The request names
    // everything it uses: the library it searches (none = every library) and, for an online search
    // over every library, where fetched papers go. Nothing falls back to a shared current library.
    const scopeAll = body.libraryId == null;
    const ingests = body.searchMode === "online" || body.searchMode === "hybrid";
    if (body.searchMode === "deep_research" && (body.libraryId != null || body.ingestLibraryId != null)) {
      throw new BadRequestError("Deep Research searches every library and collects its papers in its own collection");
    }
    if (!scopeAll && body.ingestLibraryId != null && body.ingestLibraryId !== body.libraryId) {
      throw new BadRequestError("A search of one library puts the papers it fetches in that library");
    }
    if (scopeAll && ingests && body.ingestLibraryId == null) {
      throw new BadRequestError(
        "ingestLibraryId is required: the library an online search over every library adds papers to",
      );
    }
    for (const id of [body.libraryId, body.ingestLibraryId]) if (id != null) getLibrary(id);
    const libraryId = body.libraryId ?? (ingests ? (body.ingestLibraryId ?? null) : null);
    const scope = scopeAll ? "all" : undefined;
    const listOnly = body.searchMode !== "deep_research" && body.listOnly;
    // A run missing a model or a provider is refused here, before it exists in the history.
    preflightRun(body.searchMode, { listOnly });
    resolvePaperMentions(body.mentions, "refuse");
    insertQuery(
      queryId,
      body.question,
      body.searchMode,
      libraryId,
      scopeAll ? "all" : "library",
      listOnly,
      body.mentions,
      body.preference,
      {
        filters: body.filters,
        customPrompt: body.searchMode !== "deep_research" ? body.customPrompt : undefined,
      },
    );

    const run = (write: SseWriter, signal: AbortSignal) =>
      runNamed(queryId, body.question, write, signal, async () => {
        if (body.searchMode === "deep_research") {
          await deepResearchExecute(
            queryId,
            body.question,
            body.filters,
            write,
            signal,
            undefined,
            undefined,
            body.mentions,
          );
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
            listOnly,
            body.fresh,
            scope,
            body.mentions,
            body.preference,
          );
        }
      });

    // The task starts with this SSE response as its first observer (the first event sends the queryId
    // the client reconnects to) and runs on independently of it. Its stream route replays what the run
    // stores, so the task keeps no event buffer.
    let observerWrite: SseWriter | undefined;
    const queryRun = {
      queryId,
      mode: body.searchMode,
      trigger: "new" as const,
      listOnly,
      scopeAll,
      preference: body.preference,
      mentionCount: body.mentions.length,
      client: clientKind(c),
    };
    return createObserverSseResponse(
      c,
      (observer) => {
        observerWrite = observer;
        observer("status", { step: "init", detail: "Query started", queryId });
        reportQueryStarted(queryRun);
        startBackgroundTask(queryId, run, {
          observer,
          buffer: false,
          onSettled: queryRunSettled(queryRun),
        });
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
      200: { description: "查询记录 + contexts + 运行状态（不含 DR 报告的参考文献快照，页面从运行事件读取）" },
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
      "?after=<seq>：DR 只回放该 seq 之后的事件，外加全部文本 / 推理 / 报告增量行（实时流只发不带 seq 的分块，页面无法判断已有哪些）。",
    ].join("\n"),
    responses: {
      200: {
        description: "SSE event stream (replay + live)",
        content: { "text/event-stream": {} },
      },
      404: { description: "查询不存在" },
    },
  }),
  zValidator("query", queryStreamParamsSchema),
  (c) => {
    const queryId = c.req.param("id");
    const { after: afterSeq, snapshot } = c.req.valid("query");
    // Verify query exists
    const queryStatus = getQueryStatus(queryId);
    if (queryStatus == null) throw new NotFoundError(`Query not found: ${queryId}`);

    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      async (write) => {
        observerWrite = write;

        const replay = buildQueryReplay(queryId, queryStatus, afterSeq);
        const running = isTaskRunning(queryId);
        if (!running) {
          // A failed or cancelled DR run that saved a stage can be resumed from its page.
          const resumable = drResumeRefusal(queryId, queryStatus) == null;
          if (queryStatus.status === "error") {
            replay.events.push({
              type: "error",
              data: {
                ...(queryStatus.errorMessage != null ? { message: queryStatus.errorMessage } : {}),
                ...(queryStatus.errorCode != null ? { code: queryStatus.errorCode } : {}),
                resumable,
              },
            });
          } else if (queryStatus.status === "cancelled") {
            replay.events.push({
              type: "status",
              data: {
                step: "cancelled",
                detail: queryStatus.errorMessage ?? "",
                reason: queryStatus.errorMessage ?? null,
                resumable,
              },
            });
          }
          replay.events.push({ type: "done", data: {} });
        }

        if (snapshot === "1") {
          // Queue the complete state before live events, then attach without awaiting network I/O.
          void write("query_snapshot", replay);
          if (running) attachObserver(queryId, write);
          else void write("done", {}); // Close the transport; the snapshot already contains terminal state.
        } else {
          for (const event of replay.events) await write(event.type, event.data);
          if (running) attachObserver(queryId, write);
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
 * POST /api/queries/:id/resume — Continue a failed or cancelled Deep Research run after its last
 * completed stage. Runs in the background like the original query; reconnect to /:id/stream to observe it.
 */
queriesRoute.post(
  "/:id/resume",
  describeRoute({
    tags: ["Queries"],
    summary: "从上次完成的阶段继续失败或已取消的 Deep Research",
    responses: {
      202: { description: "已在后台继续" },
      400: { description: "不是 DR、仍在运行、不是失败或已取消的运行，或没有可继续的阶段（开始前拒绝）" },
      404: { description: "查询不存在" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const status = getQueryStatus(queryId);
    if (status == null) throw new NotFoundError(`Query not found: ${queryId}`);
    const refusal = drResumeRefusal(queryId, status);
    if (refusal != null) throw new BadRequestError(refusal);
    preflightRun("deep_research", { listOnly: false });
    const resumeRun = {
      queryId,
      mode: "deep_research" as const,
      trigger: "resume" as const,
      listOnly: false,
      scopeAll: true,
      preference: status.preference,
      mentionCount: status.mentions.length,
      client: clientKind(c),
    };
    reportQueryStarted(resumeRun);
    startBackgroundTask(queryId, (write, signal) => resumeDeepResearch(queryId, write, signal), {
      buffer: false,
      onSettled: queryRunSettled(resumeRun),
    });
    return c.json({ queryId }, 202);
  },
);

/**
 * POST /api/queries/:id/regenerate — Run a quick search again in place: same question, mode, scope,
 * filters and answer instructions, same id. Its evidence, answer and follow-ups are replaced (the follow-ups were asked on the old answer).
 * The response is an SSE observer, as for POST /.
 */
queriesRoute.post(
  "/:id/regenerate",
  describeRoute({
    tags: ["Queries"],
    summary: "原地重新生成快搜（同一问题、模式、范围、筛选条件与回答指示），清除原证据、回答与追问",
    responses: {
      200: { description: "SSE event stream", content: { "text/event-stream": {} } },
      400: { description: "Deep Research 不支持，或查询仍在运行" },
      404: { description: "查询不存在" },
      409: { description: "这次运行有追问在进行" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const query = getQueryStatus(queryId);
    if (query == null) throw new NotFoundError(`Query not found: ${queryId}`);
    const searchMode = searchModeSchema.parse(query.searchMode);
    if (searchMode === "deep_research") throw new BadRequestError("A Deep Research run is not regenerated in place");
    if (isTaskRunning(queryId)) throw new BadRequestError("This run is still running");
    if (listFollowUps(queryId).some((turn) => isTaskRunning(turn.id))) {
      throw new ConflictError("A follow-up on this run is still running");
    }

    if (searchMode !== "local" && query.libraryId == null) {
      throw new BadRequestError("The library this search added papers to was deleted; start a new search instead");
    }
    // Refused before the old results are cleared.
    preflightRun(searchMode, { listOnly: query.listOnly });

    cancelTask(explainTaskId(queryId, "unread"));
    cancelTask(explainTaskId(queryId, "missing"));
    clearCachedQuestionAnalysis(queryId);
    deleteFollowUpsAfter(queryId, 0);
    clearQueryResults(queryId);
    clearFeedback(queryId);
    const scope = query.libraryScope === "all" ? "all" : undefined;
    // The question is unchanged, so a named run keeps its title; one from before titles is named now.
    // It runs with the request's own filters and answer instructions; `fresh` (a benchmarking switch that
    // re-acquires stored papers) is not kept: a rerun reuses what the first run ingested.
    const regenerate = (write: SseWriter, signal: AbortSignal) => {
      const run = () =>
        executeQuery(
          queryId,
          query.question,
          searchMode,
          query.filters,
          query.customPrompt,
          write,
          query.libraryId,
          signal,
          query.listOnly,
          false,
          scope,
          query.mentions,
          query.preference,
        );
      return query.title == null ? runNamed(queryId, query.question, write, signal, run) : run();
    };

    let observerWrite: SseWriter | undefined;
    const regenRun = {
      queryId,
      mode: searchMode,
      trigger: "regenerate" as const,
      listOnly: query.listOnly,
      scopeAll: query.libraryScope === "all",
      preference: query.preference,
      mentionCount: query.mentions.length,
      client: clientKind(c),
    };
    return createObserverSseResponse(
      c,
      (observer) => {
        observerWrite = observer;
        observer("status", { step: "init", detail: "Query started", queryId });
        reportQueryStarted(regenRun);
        startBackgroundTask(queryId, regenerate, {
          observer,
          buffer: false,
          onSettled: queryRunSettled(regenRun),
        });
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
    // Independent search angles: each is searched and scored on its own; a paper keeps its best score.
    const queries = dedupeQueries(body.queries);
    const plan: QueryPlan = {
      originalQuestion: body.queries[0] ?? "",
      cleanedQuestion: queries[0] ?? "",
      rewrites: queries,
      keyphrases: queries,
      keywords: [],
      queryIntent: "survey",
    };
    checkRequestedSources(body.sources);
    const degradations: string[] = [];
    const { ranked: papers } = await searchOnly(plan, {
      maxResults: body.maxResults,
      rerankQueries: queries,
      sources: body.sources,
      filters: body.filters,
      coCitationPath: false,
      signal: c.req.raw.signal,
      onDegradation: (notice) => degradations.push(notice.message),
    });
    const cached = cacheCandidates(papers);
    const inCorpus = findCorpusMatches(papers);
    const candidates = [...cached.entries()].map(([candidateId, p]) => ({
      candidateId,
      inCorpus: inCorpus.get(p) ?? null,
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
    if (body.sentenceFunctions != null && discourseModel() == null) {
      throw new BadRequestError(
        "Passages cannot be narrowed by sentence function here: no discourse model is installed, so no sentence is labelled. Search without sentenceFunctions.",
      );
    }
    const plan: QueryPlan = {
      originalQuestion: body.query,
      cleanedQuestion: body.query,
      rewrites: [body.query],
      keyphrases: [body.query],
      keywords: [],
      queryIntent: "factual",
    };
    // A named library limits the search; otherwise it reads every library. The reranker orders the
    // pool (on the 11-07 replay its top ten held more direct passages than the fused order, 33% vs
    // 27% on the hard questions); the per-paper cap then fills topK from the whole reranked pool,
    // and passages under the quick-search score floor are left out.
    const ranked = await localRetrieval(plan, {
      scope: body.libraryId != null ? [getLibrary(body.libraryId).id] : "all",
      paperIds: body.paperIds,
      topK: body.topK,
      filters: body.filters,
      sentenceFunctions: body.sentenceFunctions,
      signal: c.req.raw.signal,
      rerank: true,
      allCandidates: true,
    });
    const minScore = getSettings().retrieval.minRerankScore;
    const scored = ranked.filter((candidate) => candidate.rerankScore == null || candidate.rerankScore >= minScore);
    const candidates = capPerWork(scored, body.maxPerPaper).slice(0, body.topK);
    const results = buildRetrieveResults(candidates, c.req.raw.signal, body.sentenceFunctions != null);
    return c.json({ results });
  },
);
