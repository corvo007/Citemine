import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import {
  defaultDataDir,
  isDataDirLockedByEnv,
  isRunningInContainer,
  resolveConfiguredDataDir,
  resolveDataDir,
  writeCustomDataDir,
} from "@/Lib/Paths";
import {
  formatStandardMcpJson,
  inspectMcpClients,
  installMcpClient,
  isEphemeralExecutablePath,
  resolveMcpInvocation,
  uninstallMcpClient,
} from "@/Lib/Mcp/Setup";
import { isAuthEnabled, isRemoteAccessConfigured } from "@/Lib/Server/LocalServerSecurity";
import { getDaemonAbout } from "@/Lib/Server/About";
import { checkForDaemonUpdate } from "@/Lib/Server/UpdateCheck";
import { dismissDaemonExit, readDaemonExit } from "@/Lib/Server/DaemonExit";
import { buildDiagnosticsBundle, readDaemonLogs } from "@/Lib/Server/Diagnostics";
import { configuredSecrets } from "@/Services/Settings";
import {
  daemonDataDirStateSchema,
  daemonDataDirUpdateSchema,
  daemonExitActionSchema,
  daemonLogsQuerySchema,
  daemonUpdateCheckQuerySchema,
  type DaemonDataDirState,
} from "@/Types/Daemon";
import { mcpClientsActionResponseSchema, mcpClientsActionSchema, mcpClientsResponseSchema } from "@/Types/McpSetup";

function dataDirLockedReason(): "env" | "remote" | "container" | null {
  if (isRunningInContainer()) return "container";
  if (isAuthEnabled() || isRemoteAccessConfigured()) return "remote";
  if (isDataDirLockedByEnv()) return "env";
  return null;
}

function readDataDirState(cloudSyncProvider: string | null = null): DaemonDataDirState {
  const active = resolveDataDir();
  const configured = resolveConfiguredDataDir();
  const lockedReason = dataDirLockedReason();
  return daemonDataDirStateSchema.parse({
    active,
    configured,
    defaultDir: defaultDataDir(),
    lockedByEnv: lockedReason != null,
    lockedReason,
    cloudSyncProvider,
    pendingRestart: configured !== active,
  });
}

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

/** GET /api/daemon/update-check — check GitHub Releases for a newer version (read-only, never downloads or installs). */
daemonRoute.get(
  "/update-check",
  describeRoute({
    tags: ["System"],
    summary: "检查 GitHub Releases 是否有新版本（只检查不更新）",
    description:
      "查询 GitHub Releases 最新正式版本并与当前版本比较，默认内存缓存 30 分钟；传 `?force=true` 跳过缓存。仅检查提示，不执行下载或安装。",
    responses: { 200: { description: "DaemonUpdateCheck" } },
  }),
  zValidator("query", daemonUpdateCheckQuerySchema),
  async (c) => {
    const query = c.req.valid("query");
    return c.json(
      await checkForDaemonUpdate({
        force: query.force === "true",
        signal: c.req.raw.signal,
      }),
    );
  },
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

/** GET /api/daemon/logs — view recent redacted logs, or export a diagnostic bundle when `?export=true`. */
daemonRoute.get(
  "/logs",
  describeRoute({
    tags: ["System"],
    summary: "查看或导出脱敏后的运行日志",
    description:
      "默认返回脱敏后的应用日志、stderr 或异常退出历史；传 `?export=true` 时返回可直接附到 GitHub Issue 的单文件诊断包。",
    responses: { 200: { description: "DaemonLogsResponse | DaemonDiagnosticsExport" } },
  }),
  zValidator("query", daemonLogsQuerySchema),
  async (c) => {
    const query = c.req.valid("query");
    if (query.export === "true") {
      return c.json(await buildDiagnosticsBundle(configuredSecrets()));
    }
    return c.json(await readDaemonLogs({ ...query, secrets: configuredSecrets() }));
  },
);

/** GET /api/daemon/data-dir — active, configured and default data directory paths. */
daemonRoute.get(
  "/data-dir",
  describeRoute({
    tags: ["System"],
    summary: "读取当前与已配置的数据目录",
    description: "返回当前生效的数据目录、下次启动将使用的数据目录、默认目录以及是否被 CITEMINE_DATA_DIR 锁定。",
    responses: { 200: { description: "DaemonDataDirState" } },
  }),
  (c) => c.json(readDataDirState()),
);

/** POST /api/daemon/data-dir — save a custom data directory (or null to restore default) for the next startup. */
daemonRoute.post(
  "/data-dir",
  describeRoute({
    tags: ["System"],
    summary: "更改数据目录（重启后生效）",
    description: "将用户选择的数据目录写入固定安装目录中的指针文件，不搬迁旧目录数据；传 null 恢复默认目录。",
    responses: {
      200: { description: "DaemonDataDirState" },
      400: { description: "Invalid path or directory not writable" },
      409: { description: "Locked by CITEMINE_DATA_DIR environment variable" },
    },
  }),
  zValidator("json", daemonDataDirUpdateSchema),
  (c) => {
    const lockedReason = dataDirLockedReason();
    if (lockedReason != null) {
      const msg =
        lockedReason === "container"
          ? "Data directory is fixed to the mounted volume in container deployments."
          : lockedReason === "remote"
            ? "Data directory cannot be changed over remote access."
            : "Data directory is controlled by the CITEMINE_DATA_DIR environment variable.";
      return c.json({ error: msg }, 409);
    }
    const { dataDir } = c.req.valid("json");
    try {
      const written = writeCustomDataDir(dataDir);
      return c.json(readDataDirState(written.cloudSyncProvider));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  },
);

function mcpUnavailableReason(): "remote" | "container" | "translocated" | null {
  if (isRunningInContainer()) return "container";
  if (isAuthEnabled() || isRemoteAccessConfigured()) return "remote";
  const invocation = resolveMcpInvocation();
  if (isEphemeralExecutablePath(invocation.command)) return "translocated";
  return null;
}

/** GET /api/daemon/mcp-clients — detect local AI assistants and CiteMine MCP config status. */
daemonRoute.get(
  "/mcp-clients",
  describeRoute({
    tags: ["System"],
    summary: "探测本机 AI 助手的 MCP 配置状态",
    description:
      "检测 10 家主流 AI 助手（Claude Code、Claude Desktop、Codex、OpenCode、Cursor、Gemini CLI、Antigravity、Zed、VS Code、Windsurf）是否安装以及 CiteMine MCP 配置状态；远程/容器/macOS 临时路径返回 available=false。",
    responses: { 200: { description: "McpClientsResponse" } },
  }),
  (c) => {
    const unavailableReason = mcpUnavailableReason();
    const available = unavailableReason == null;
    const invocation = resolveMcpInvocation();
    const offerManualJson = unavailableReason !== "container" && unavailableReason !== "remote";
    return c.json(
      mcpClientsResponseSchema.parse({
        available,
        unavailableReason,
        invocation,
        standardConfigJson: offerManualJson ? formatStandardMcpJson(invocation) : "",
        clients: available ? inspectMcpClients() : [],
      }),
    );
  },
);

/** POST /api/daemon/mcp-clients — install or uninstall CiteMine MCP config in selected local AI assistants. */
daemonRoute.post(
  "/mcp-clients",
  describeRoute({
    tags: ["System"],
    summary: "一键写入或移除本机 AI 助手的 CiteMine MCP 配置",
    description: "按各家助手配置文件格式写入或移除 citemine 项，写入前自动集中备份原文件；远程/容器/临时路径拒绝执行。",
    responses: {
      200: { description: "McpClientsActionResponse" },
      403: { description: "Not available in remote, container, or translocated mode" },
    },
  }),
  zValidator("json", mcpClientsActionSchema),
  async (c) => {
    const reason = mcpUnavailableReason();
    if (reason != null) {
      const msg =
        reason === "translocated"
          ? process.platform === "linux"
            ? "One-click MCP setup is unavailable when running from a Linux AppImage mount. Use the standalone CiteMine CLI release instead."
            : "Move CiteMine.app to /Applications before configuring MCP."
          : "One-click MCP setup is only available for local installations.";
      return c.json({ error: msg }, 403);
    }
    const body = c.req.valid("json");
    const outcomes = [];
    for (const id of body.clientIds) {
      outcomes.push(
        body.action === "install"
          ? await installMcpClient(id, { force: body.force })
          : await uninstallMcpClient(id, { force: body.force }),
      );
    }
    return c.json(
      mcpClientsActionResponseSchema.parse({
        outcomes,
        clients: inspectMcpClients(),
      }),
    );
  },
);
