import { Hono, type Context } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { BadRequestError, ConflictError, NotFoundError } from "@/Lib/Errors/ApiError";
import { type SseWriter, createObserverSseResponse } from "@/Lib/Pipeline/SSE";
import {
  attachObserver,
  cancelTask,
  detachObserver,
  isTaskRunning,
  startBackgroundTask,
} from "@/Lib/Pipeline/TaskRegistry";
import { countRankedContexts, getQueryStatus } from "@/Services/Query/QueryRepository";
import {
  getFollowUp,
  insertFollowUp,
  deleteFollowUpsAfter,
  listFollowUps,
  restartFollowUp,
  type FollowUpRow,
} from "@/Services/Query/FollowUp/FollowUpRepository";
import { executeFollowUp } from "@/Services/Query/FollowUp/FollowUpExecutor";
import { preflightFollowUp } from "@/Services/Preflight";
import { followUpSettled } from "@/Services/Telemetry/Runs";
import { clearFeedback } from "@/Services/Feedback/FeedbackRepository";
import { resolvePaperMentions } from "@/Services/Library/PaperMentions";
import { followUpBodySchema, type FollowUp } from "@/Types/FollowUp";

/** Follow-up questions on a finished run. Mounted under /api/queries beside the query routes. */
export const followUpsRoute = new Hono();

const toFollowUp = (row: FollowUpRow): FollowUp => ({ ...row, isRunning: isTaskRunning(row.id) });

function requireFollowUp(queryId: string, followUpId: string): FollowUpRow {
  const turn = getFollowUp(followUpId);
  if (turn == null || turn.queryId !== queryId) throw new NotFoundError(`Follow-up not found: ${followUpId}`);
  return turn;
}

/**
 * A turn can start once the run is over and has a result (an answer, or a list-only search's evidence),
 * while no other turn on it is running, and while the answer role has a model.
 */
function assertCanAnswer(queryId: string): void {
  const query = getQueryStatus(queryId);
  if (query == null) throw new NotFoundError(`Query not found: ${queryId}`);
  if (isTaskRunning(queryId)) throw new BadRequestError("This run is still running");
  if ((query.answer ?? "").trim().length === 0 && !(query.listOnly && countRankedContexts(queryId) > 0)) {
    throw new BadRequestError("This run has no answer or evidence to follow up");
  }
  if (listFollowUps(queryId).some((turn) => isTaskRunning(turn.id))) {
    throw new ConflictError("A follow-up on this run is still running");
  }
  preflightFollowUp();
}

/** Answer a turn in the background; the response is its first SSE observer. */
function answerTurn(c: Context, turn: FollowUpRow): Response {
  startBackgroundTask(turn.id, (write, signal) => executeFollowUp(turn.id, write, signal), {
    onSettled: followUpSettled(turn.id),
  });
  let observerWrite: SseWriter | undefined;
  return createObserverSseResponse(
    c,
    (write) => {
      observerWrite = write;
      write("status", { step: "init", followUpId: turn.id, seq: turn.seq });
      attachObserver(turn.id, write);
    },
    () => {
      if (observerWrite != null) detachObserver(turn.id, observerWrite);
    },
  );
}

/** GET /api/queries/:id/followups — The run's follow-up thread, oldest first. */
followUpsRoute.get(
  "/:id/followups",
  describeRoute({
    tags: ["Queries"],
    summary: "列出一次运行的追问",
    responses: { 200: { description: "追问列表（按顺序）" }, 404: { description: "查询不存在" } },
  }),
  (c) => {
    const queryId = c.req.param("id");
    if (getQueryStatus(queryId) == null) throw new NotFoundError(`Query not found: ${queryId}`);
    return c.json(listFollowUps(queryId).map(toFollowUp));
  },
);

/**
 * POST /api/queries/:id/followups — Ask a follow-up on a finished run. Runs in the background like a
 * query; the response is the first SSE observer (status, evidence, answer_delta, answer, error, done).
 */
followUpsRoute.post(
  "/:id/followups",
  describeRoute({
    tags: ["Queries"],
    summary: "追问：在已完成的快搜或 Deep Research 结果上继续提问",
    description: "后台任务，返回 SSE 观察流；断开不取消，可用 GET /:id/followups/:followUpId/stream 重连。",
    responses: {
      200: { description: "SSE event stream", content: { "text/event-stream": {} } },
      400: { description: "运行仍在进行，没有可追问的回答或证据，或 @ 引用的论文不存在" },
      404: { description: "查询不存在" },
      409: { description: "这次运行已有一个追问在进行" },
    },
  }),
  zValidator("json", followUpBodySchema),
  (c) => {
    const queryId = c.req.param("id");
    const body = c.req.valid("json");
    assertCanAnswer(queryId);
    resolvePaperMentions(body.mentions, "refuse");
    return answerTurn(c, insertFollowUp(queryId, body.question, body.quote ?? null, body.mentions));
  },
);

/**
 * POST /api/queries/:id/followups/:followUpId/regenerate — Answer a turn's question (and quote) again,
 * in place. The turns after it were asked on the old answer and are dropped.
 */
followUpsRoute.post(
  "/:id/followups/:followUpId/regenerate",
  describeRoute({
    tags: ["Queries"],
    summary: "重新生成一轮追问的回答",
    description: "同一问题和引用重跑，原地替换这一轮的回答与证据，并删除它之后的追问；返回 SSE 观察流。",
    responses: {
      200: { description: "SSE event stream", content: { "text/event-stream": {} } },
      400: { description: "运行仍在进行" },
      404: { description: "追问不存在" },
      409: { description: "这次运行已有一个追问在进行" },
    },
  }),
  (c) => {
    const queryId = c.req.param("id");
    const turn = requireFollowUp(queryId, c.req.param("followUpId"));
    assertCanAnswer(queryId);
    deleteFollowUpsAfter(queryId, turn.seq);
    restartFollowUp(turn.id);
    clearFeedback(turn.id);
    return answerTurn(c, turn);
  },
);

/** GET /api/queries/:id/followups/:followUpId/stream — Watch a running follow-up, or replay a finished one. */
followUpsRoute.get(
  "/:id/followups/:followUpId/stream",
  describeRoute({
    tags: ["Queries"],
    summary: "重连到追问的 SSE 流",
    responses: {
      200: { description: "SSE event stream", content: { "text/event-stream": {} } },
      404: { description: "追问不存在" },
    },
  }),
  (c) => {
    const turn = requireFollowUp(c.req.param("id"), c.req.param("followUpId"));
    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      async (write) => {
        observerWrite = write;
        // A running turn replays its buffered events (the answer so far is rebuilt from its deltas).
        if (isTaskRunning(turn.id)) {
          attachObserver(turn.id, write);
          return;
        }
        for (const item of turn.evidence) await write("evidence", item);
        if (turn.status === "error") await write("error", turn.error != null ? { message: turn.error } : {});
        else if (turn.status === "cancelled")
          await write("status", { step: "cancelled", detail: turn.error, answer: turn.answer });
        else await write("answer", { text: turn.answer });
        await write("done", {});
      },
      () => {
        if (observerWrite != null) detachObserver(turn.id, observerWrite);
      },
    );
  },
);

/** POST /api/queries/:id/followups/:followUpId/cancel — Stop a running follow-up. */
followUpsRoute.post(
  "/:id/followups/:followUpId/cancel",
  describeRoute({
    tags: ["Queries"],
    summary: "取消运行中的追问",
    responses: { 204: { description: "已取消" }, 404: { description: "追问不存在或已结束" } },
  }),
  (c) => {
    const turn = requireFollowUp(c.req.param("id"), c.req.param("followUpId"));
    if (!cancelTask(turn.id)) throw new NotFoundError(`Follow-up not running: ${turn.id}`);
    return c.body(null, 204);
  },
);
