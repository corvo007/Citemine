import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { telemetryKeys } from "@/Lib/Telemetry/Config";
import { forwardSentryEnvelope } from "@/Lib/Telemetry/Sentry";
import { acknowledgeNotice, setTelemetryEnabled, telemetryStatus, track } from "@/Lib/Telemetry/Telemetry";
import { ServiceUnavailableError } from "@/Lib/Errors/ApiError";
import { telemetryActionSchema } from "@/Types/Telemetry";

/** Anonymous usage statistics and crash reports: the user's switch, the first-run notice and the page's events. */
export const telemetryRoute = new Hono();

/** GET /api/telemetry — whether telemetry is on, why not, and what the page's crash reporter needs. */
telemetryRoute.get(
  "/",
  describeRoute({
    tags: ["System"],
    summary: "匿名使用统计与崩溃报告的状态",
    responses: { 200: { description: "TelemetryStatus" } },
  }),
  (c) => c.json(telemetryStatus()),
);

/**
 * POST /api/telemetry — { action: "set", enabled } (the About page, `citemine telemetry`),
 * { action: "acknowledge" } (a client showed the notice), { action: "track", payload } (a page event).
 */
telemetryRoute.post(
  "/",
  describeRoute({
    tags: ["System"],
    summary: "开关遥测、确认已展示提示、上报页面事件",
    responses: { 200: { description: "TelemetryStatus" } },
  }),
  zValidator("json", telemetryActionSchema),
  async (c) => {
    const body = c.req.valid("json");
    switch (body.action) {
      case "set":
        return c.json(await setTelemetryEnabled(body.enabled));
      case "acknowledge":
        return c.json(await acknowledgeNotice());
      case "track":
        for (const event of body.events) track(event.event, event.properties);
        return c.json(telemetryStatus());
    }
  },
);

/**
 * POST /api/telemetry/sentry — the page's crash reports. The browser sends its Sentry envelopes here
 * (an ad blocker or proxy rule list stops them going to Sentry directly), and only envelopes carrying
 * this build's own DSN are forwarded, while telemetry is on.
 */
telemetryRoute.post(
  "/sentry",
  describeRoute({
    tags: ["System"],
    summary: "转发页面的崩溃报告到 Sentry（只转发本构建的 DSN）",
    responses: { 200: { description: "Sentry 的应答" }, 503: { description: "遥测未开启" } },
  }),
  async (c) => {
    const status = telemetryStatus();
    const dsn = telemetryKeys().sentryDsn;
    if (status.sentry == null || dsn.length === 0) throw new ServiceUnavailableError("Crash reporting is off");
    return forwardSentryEnvelope(c.req.raw, dsn);
  },
);
