import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { getDaemonAbout } from "@/Lib/Server/About";
import { dismissDaemonExit, readDaemonExit } from "@/Lib/Server/DaemonExit";
import { buildDiagnosticsBundle, readDaemonLogs } from "@/Lib/Server/Diagnostics";
import { configuredSecrets } from "@/Services/Settings";
import { daemonExitActionSchema, daemonLogsQuerySchema } from "@/Types/Daemon";

export const daemonRoute = new Hono();

/** GET /api/daemon/about — version, commit hash, build metadata, core dependency versions, and local paths. */
daemonRoute.get(
  "/about",
  describeRoute({
    tags: ["System"],
    summary: "应用版本、构建信息与本地路径",
    description:
      "返回版本号、Git 提交哈希、构建标识与时间、核心引擎版本以及数据/日志/资源目录路径，用于设置中的「关于」页面。",
    responses: { 200: { description: "DaemonAbout" } },
  }),
  async (c) => c.json(await getDaemonAbout()),
);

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

/** GET /api/daemon/logs — view recent redacted logs (app, stderr, or exit history). */
daemonRoute.get(
  "/logs",
  describeRoute({
    tags: ["System"],
    summary: "查看脱敏后的近期运行日志",
    description: "返回脱敏后的应用日志、stderr 或异常退出历史，用于界面内排查问题。",
    responses: { 200: { description: "DaemonLogsResponse" } },
  }),
  zValidator("query", daemonLogsQuerySchema),
  async (c) => {
    const query = c.req.valid("query");
    return c.json(await readDaemonLogs({ ...query, secrets: configuredSecrets() }));
  },
);

/** GET /api/daemon/logs/export — build a single redacted diagnostic text bundle ready for GitHub issues. */
daemonRoute.get(
  "/logs/export",
  describeRoute({
    tags: ["System"],
    summary: "导出脱敏后的诊断日志包",
    description:
      "打包应用版本、依赖、本地路径、异常退出记录、stderr、告警错误与请求记录（按本机配置的密钥值及常见格式脱敏 API Key、Token 与密码），供本地保存或附到 GitHub Issue。",
    responses: { 200: { description: "DaemonDiagnosticsExport" } },
  }),
  async (c) => c.json(await buildDiagnosticsBundle(configuredSecrets())),
);
