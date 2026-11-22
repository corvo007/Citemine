import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { dismissDaemonExit, readDaemonExit } from "@/Lib/Server/DaemonExit";
import { daemonExitActionSchema } from "@/Types/Daemon";

export const daemonRoute = new Hono();

/** GET /api/daemon/last-exit — how the previous daemon ended when it did not exit cleanly, or null. */
daemonRoute.get(
  "/last-exit",
  describeRoute({
    tags: ["System"],
    summary: "上一个后端进程的异常退出记录",
    description: "由 supervisor 在后端非正常退出时写下（退出码或信号、stderr 末尾）；没有记录时为 null。",
    responses: { 200: { description: "DaemonExit | null" } },
  }),
  (c) => c.json(readDaemonExit()),
);

/** POST /api/daemon/last-exit { action: "dismiss" } — the user has seen it; the exit stays in logs/daemon-exit.log. */
daemonRoute.post(
  "/last-exit",
  describeRoute({
    tags: ["System"],
    summary: "关闭异常退出提示",
    responses: { 200: { description: "{ ok: true }" } },
  }),
  zValidator("json", daemonExitActionSchema),
  (c) => {
    c.req.valid("json");
    dismissDaemonExit();
    return c.json({ ok: true });
  },
);
