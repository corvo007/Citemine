import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { submitFeedback } from "@/Services/Feedback/Feedback";
import { listFeedback } from "@/Services/Feedback/FeedbackRepository";
import { feedbackBodySchema } from "@/Types/Feedback";

/** Ratings of answers, reports and follow-up turns (Services/Feedback/Feedback.ts). */
export const feedbackRoute = new Hono();

/** GET /api/feedback/:queryId — the run's ratings, to show them again when it is reopened. */
feedbackRoute.get(
  "/:queryId",
  describeRoute({
    tags: ["Queries"],
    summary: "一次运行的反馈（回答 / 综述与各条追问）",
    responses: { 200: { description: "Feedback[]" } },
  }),
  (c) => c.json(listFeedback(c.req.param("queryId"))),
);

/**
 * POST /api/feedback — rate an answer, report or follow-up turn: { queryId, followUpId?, rating,
 * tags, comment? }. Replaces an earlier rating of the same result and sends the run with it.
 */
feedbackRoute.post(
  "/",
  describeRoute({
    tags: ["Queries"],
    summary: "提交反馈（随反馈发送本次运行的问题、证据与回答）",
    responses: { 200: { description: "Feedback" }, 404: { description: "运行或追问不存在" } },
  }),
  zValidator("json", feedbackBodySchema),
  (c) => c.json(submitFeedback(c.req.valid("json"))),
);
