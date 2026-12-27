/**
 * Daemon — Reusable server lifecycle for all entry points.
 *
 * Called by: DevServer.ts (dev), CLI `serve`, SEA entry (including desktop sidecar).
 * Owns: logger init → DB init → provider registration → HTTP serve →
 *       idle timeout → graceful shutdown → port file management.
 */

import { writeFileSync, unlinkSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { z } from "zod";
import { isDataDirLockedByEnv, isRunningInContainer, resolveDataDir } from "@/Lib/Paths";
import { syncOutdatedMcpClients } from "@/Lib/Mcp/Setup";
import { initLogger, log, flushLogger } from "@/Lib/Logger";
import { serve, type ServerType } from "@hono/node-server";
import { initializeDatabase } from "@/DB/Seed";
import { sqlite, DATA_DIR } from "@/DB/Client";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { llmProvidersBodySchema, embeddingBodySchema, rerankerBodySchema } from "@/Types/Settings";
import { zoteroConfigSchema } from "@/Types/Zotero";
import { refreshModelCapabilities, MODEL_CAPABILITIES_REFRESH_MS } from "@/Lib/Models/ModelCapabilities";
import { cleanupOrphanQueriesOnStartup, cleanupStaleQueries } from "@/Services/Query/QueryRepository";
import { cleanupOrphanFollowUpsOnStartup } from "@/Services/Query/FollowUp/FollowUpRepository";
import { cancelAllTasksAndWait, getRunningTaskIds } from "@/Lib/Pipeline/TaskRegistry";
import { IdleClock } from "@/Lib/Server/IdleClock";
import { citemineBuildId } from "@/Lib/Server/Version";
import { checkRemoteExposure, isAuthEnabled, isRemoteAccessConfigured } from "@/Lib/Server/LocalServerSecurity";
import {
  getSettings,
  saveLlmProviders,
  saveLlm,
  saveEmbedding,
  saveReranker,
  isReindexRequired,
  saveZotero,
  applyStartupEnv,
  configuredSecrets,
} from "@/Services/Settings";
import {
  captureError,
  flushTelemetry,
  activeSessionId,
  shutdownTelemetry,
  startTelemetry,
  telemetryStatus,
} from "@/Lib/Telemetry/Telemetry";
import { isTelemetryDebug } from "@/Lib/Telemetry/Config";
import { setScrubSecrets } from "@/Lib/Telemetry/Scrub";
import { startNativeCrashReporting } from "@/Lib/Native/CrashReporting";
import { reportPreviousCrash, reportStartup } from "@/Services/Telemetry/Startup";
import { reportMachine } from "@/Lib/Telemetry/SystemInfo";
import { sendsRunFiles, startRunUploads, stopRunUploads } from "@/Lib/Telemetry/RunUpload";
import { setTracingForTelemetry } from "@/Lib/Pipeline/Tracer";
import { setContactEmail, setGlobalHttpProxy } from "@/Lib/HttpClient";
import { installGlobalFetchProxy, setGlobalFetchProxy } from "@/Lib/GlobalFetchProxy";
import { stopLocalExtractor } from "@/Providers/OCR/LocalExtractorThread";
import { startDiscourseLabelling, stopDiscourseLabelling } from "@/Services/Discourse/DiscourseTagger";
import { initializePlugins, shutdownPlugins } from "@/Services/Plugins/PluginManager";
import { onModelsDownloaded, resumeLocalModelDownload } from "@/Lib/LocalModels/Download";
import app, { isDaemonBusy, setShutdownCallback } from "@/App";
import { StartupError } from "@/Lib/Errors/StartupError";

// ─── Types ───

export interface DaemonHandle {
  /** Actual port the server is listening on. */
  port: number;
  /** Graceful shutdown — flush DB, delete port file, exit. */
  shutdown: () => Promise<void>;
}

export interface StartServerOpts {
  /** Listen address. Default: CITEMINE_HOST or 127.0.0.1; containers use 0.0.0.0. */
  hostname?: string;
  /** HTTP port. Default: CITEMINE_PORT or 3000. */
  port?: number;
  /** Background daemons select an available port if the preferred port is occupied. */
  autoPort?: boolean;
  /** Must be set via CITEMINE_DATA_DIR before importing Server when overriding the default. */
  dataDir?: string;
  /** Log level. Default: env LOG_LEVEL ?? "info" */
  logLevel?: string;
  /** Idle timeout in ms. 0 = disabled. Default: CITEMINE_IDLE_TIMEOUT or 10 min. */
  idleTimeoutMs?: number;
  /** Register SIGTERM/SIGINT handlers. Default: true. */
  registerSignals?: boolean;
  /** Path to JSON config file for deep merge into settings. */
  configPath?: string;
  /** Enable pipeline tracing. Writes trace files to data/traces/. Default: env TRACE ?? false */
  trace?: boolean;
}

/** `serve --config` file: each present block is merged over the current settings, then validated. */
const configFileSchema = z.object({
  zotero: z.record(z.string(), z.unknown()).nullish(),
  llmProviders: z.unknown(),
  embedding: z.record(z.string(), z.unknown()).nullish(),
  reranker: z.record(z.string(), z.unknown()).nullish(),
});

// ─── startServer ───

export async function startServer(opts?: StartServerOpts): Promise<DaemonHandle> {
  const dataDir = opts?.dataDir != null ? resolve(opts.dataDir) : resolveDataDir();
  if (dataDir !== DATA_DIR) {
    throw new Error("Set CITEMINE_DATA_DIR before importing Server so the database and daemon use the same directory.");
  }
  let port = z.coerce
    .number()
    .int()
    .min(0)
    .max(65535)
    .parse(opts?.port ?? process.env["CITEMINE_PORT"] ?? 3000);
  const hostname = z
    .string()
    .min(1)
    .parse(opts?.hostname ?? process.env["CITEMINE_HOST"] ?? "127.0.0.1");
  const logLevel = opts?.logLevel ?? process.env["LOG_LEVEL"] ?? "info";
  const idleTimeoutMs = z.coerce
    .number()
    .int()
    .nonnegative()
    .safe()
    .parse(
      opts?.idleTimeoutMs ??
        z
          .string()
          .regex(/^\d+$/, "CITEMINE_IDLE_TIMEOUT must be milliseconds (0 disables idle shutdown)")
          .parse(process.env["CITEMINE_IDLE_TIMEOUT"] ?? "600000"),
    );
  const registerSignals = opts?.registerSignals ?? true;

  if (opts?.trace === true) process.env["TRACE"] = "1";

  // DATA_DIR is locked at import time in DB/Client.ts (verified above). Do not write CITEMINE_DATA_DIR
  // back into process.env here, otherwise isDataDirLockedByEnv() would mistake the default/custom dir
  // for an explicit environment override.

  // ── Init sequence ──

  await initLogger({ mode: "api", level: logLevel, logDir: join(dataDir, "logs") });
  checkRemoteExposure();

  // Before anything else can fail: a crash during startup is the one users can least describe.
  // Keep in-memory trace spans enabled whenever opt-in feedback uploads are configured (`sendsRunFiles()`).
  setTracingForTelemetry(sendsRunFiles());
  await startTelemetry();
  // Native crash reporting follows Sentry availability (independent of usage telemetry).
  const sentry = telemetryStatus().sentry;
  if (sentry != null && !isTelemetryDebug()) {
    void startNativeCrashReporting({
      dsn: sentry.dsn,
      release: sentry.release,
      environment: sentry.environment,
      userId: sentry.installId,
      tags: { area: "native", os: process.platform, arch: process.arch, session_id: activeSessionId() },
    });
  }
  // The outbox is sent whether telemetry is on or off: it holds feedback the user chose to send, and run
  // files queued while telemetry was on, which are still sent after it is turned off.
  startRunUploads();

  process.on("unhandledRejection", (reason) => {
    log.error(
      { module: "Process" },
      `Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`,
    );
    captureError(reason, { area: "unhandled_rejection" });
  });
  process.on("uncaughtException", (err) => {
    log.error({ module: "Process" }, `Uncaught exception: ${err.stack ?? err.message}`);
    captureError(err, { area: "uncaught_exception", level: "fatal" });
    void flushTelemetry().finally(() => process.exit(1));
  });

  await initializeDatabase();
  setScrubSecrets(configuredSecrets);
  const appliedEnv = applyStartupEnv(process.env);
  if (appliedEnv.length > 0) {
    log.info({ module: "Config" }, `${appliedEnv.join(", ")} changed since the last start → Zotero settings updated`);
  }
  registerAllProviders();

  // If the desktop SEA binary moved since the user configured MCP, refresh stale paths in place.
  if (
    typeof __CITEMINE_SEA__ !== "undefined" &&
    __CITEMINE_SEA__ &&
    !isRunningInContainer() &&
    !isAuthEnabled() &&
    !isRemoteAccessConfigured() &&
    !isDataDirLockedByEnv()
  ) {
    void syncOutdatedMcpClients()
      .then((results) => {
        const synced = results.filter((item) => item.ok && item.status === "updated");
        if (synced.length > 0) {
          log.info({ module: "McpSetup" }, `Updated moved CiteMine MCP path in: ${synced.map((s) => s.id).join(", ")}`);
        }
      })
      .catch((err: unknown) => {
        log.warn({ module: "McpSetup", err }, "Could not check outdated MCP client paths");
      });
  }

  // ── Install dual-layer global proxy & polite-pool contact email before any outbound requests ──
  const initialSettings = getSettings();
  installGlobalFetchProxy();
  try {
    setGlobalHttpProxy(initialSettings.network.proxy);
    setGlobalFetchProxy(initialSettings.network.proxy);
  } catch (err) {
    log.warn({ module: "Startup", err }, "Ignoring invalid saved global proxy configuration on startup");
  }
  setContactEmail(initialSettings.contactEmail);
  await initializePlugins();

  // Sentence labelling picks up the works that are still waiting; a no-op without an installed model.
  startDiscourseLabelling();
  // Continue a model download an earlier process began; labelling starts again when its model arrives.
  onModelsDownloaded((group) => {
    if (group === "discourse") startDiscourseLabelling();
  });
  resumeLocalModelDownload();

  const orphaned = cleanupOrphanQueriesOnStartup();
  if (orphaned > 0) log.info({ module: "Startup" }, `Cancelled ${orphaned} orphan query(s) from previous session`);
  const orphanFollowUps = cleanupOrphanFollowUpsOnStartup();
  if (orphanFollowUps > 0)
    log.info({ module: "Startup" }, `Cancelled ${orphanFollowUps} orphan follow-up(s) from previous session`);

  // ── CITEMINE_API_KEY: create/update SiliconFlow provider + Embedding + Reranker ──

  const apiKey = process.env["CITEMINE_API_KEY"];
  if (apiKey != null && apiKey.length > 0) {
    const SILICONFLOW_PROVIDER_ID = "prov_siliconflow";
    const SILICONFLOW_PROVIDER_NAME = "SiliconFlow";
    const SILICONFLOW_HOST = "https://api.siliconflow.cn/v1";
    const SF_MODEL_ID = "sf_deepseek_v41_flash";
    const SF_PLANNER_MODEL_ID = "sf_deepseek_v41_flash_planner";
    const SF_JUDGE_MODEL_ID = "sf_deepseek_v41_flash_judge";
    const s = getSettings();

    // LLM: create or update the SiliconFlow provider, don't touch others. It is found by the id this
    // setup gives it, so a rename keeps it (and its name), or by name when it was added by hand.
    const byId = s.llmProviders.findIndex((p) => p.id === SILICONFLOW_PROVIDER_ID);
    const existingIdx = byId >= 0 ? byId : s.llmProviders.findIndex((p) => p.name === SILICONFLOW_PROVIDER_NAME);
    const existing = existingIdx >= 0 ? s.llmProviders[existingIdx] : undefined;
    const sfProvider = {
      id: existing?.id ?? SILICONFLOW_PROVIDER_ID,
      name: existing?.name ?? SILICONFLOW_PROVIDER_NAME,
      type: "openai" as const,
      apiHost: SILICONFLOW_HOST,
      apiKey,
      enabled: true,
      // Planner sits on the quick-search critical path: thinking off (≈5 s vs 25–64 s on SiliconFlow). The judge
      // explains every listed passage in batches: thinking off, ≈5 s a batch against its 120 s deadline
      // (docs/reports/2026-11-07-evidence-rationale-timeout.md, user's choice).
      models: existing?.models ?? [
        {
          id: SF_MODEL_ID,
          name: "DeepSeek V4.1 Flash",
          model: "deepseek-ai/DeepSeek-V4.1-Flash",
          maxTokens: 8192,
          temperature: 0.3,
        },
        {
          id: SF_PLANNER_MODEL_ID,
          name: "DeepSeek V4.1 Flash (planner, no thinking)",
          model: "deepseek-ai/DeepSeek-V4.1-Flash",
          maxTokens: 8192,
          temperature: 0.2,
          thinking: "disabled" as const,
        },
        {
          id: SF_JUDGE_MODEL_ID,
          name: "DeepSeek V4.1 Flash (judge, no thinking)",
          model: "deepseek-ai/DeepSeek-V4.1-Flash",
          maxTokens: 8192,
          temperature: 0.3,
          thinking: "disabled" as const,
        },
      ],
    };
    const providers =
      existingIdx >= 0
        ? s.llmProviders.map((p, i) => (i === existingIdx ? sfProvider : p))
        : [...s.llmProviders, sfProvider];
    saveLlmProviders(providers);

    // Roles: the start that creates the provider gives each of the 8 roles still without a model its own
    // (planner and judge their no-thinking entries). Later starts only refresh the key, so a role the user
    // changed or left unconfigured on purpose (the optional judge and summarizer) stays as they set it.
    if (existing == null) {
      const roles = getSettings().llmRoleAssignments;
      const fill = (modelId: string, sfModelId: string) => (modelId.length > 0 ? modelId : sfModelId);
      saveLlm({
        planner: fill(roles.planner, SF_PLANNER_MODEL_ID),
        answer: fill(roles.answer, SF_MODEL_ID),
        judge: fill(roles.judge, SF_JUDGE_MODEL_ID),
        summarizer: fill(roles.summarizer, SF_MODEL_ID),
        deepResearch: {
          coordinator: fill(roles.deepResearch.coordinator, SF_MODEL_ID),
          researcher: fill(roles.deepResearch.researcher, SF_MODEL_ID),
          evaluator: fill(roles.deepResearch.evaluator, SF_MODEL_ID),
          writer: fill(roles.deepResearch.writer, SF_MODEL_ID),
        },
      });
    }

    // Embedding: point to SiliconFlow (must set provider type to avoid vLLM messages format)
    saveEmbedding({
      ...s.embedding,
      provider: "siliconflow",
      baseUrl: SILICONFLOW_HOST,
      apiKey,
      model: s.embedding.model,
    });

    // Reranker: point to SiliconFlow (must set provider type to avoid vLLM /score format)
    saveReranker({
      ...s.reranker,
      provider: "siliconflow",
      baseUrl: SILICONFLOW_HOST,
      apiKey,
      model: s.reranker.model,
    });

    log.info(
      { module: "Config" },
      `CITEMINE_API_KEY → SiliconFlow provider ${existingIdx >= 0 ? "updated" : "created"}`,
    );
  }

  // ── --config: deep merge from JSON file ──

  if (opts?.configPath != null) {
    if (!existsSync(opts.configPath)) {
      log.error({ module: "Config" }, `Config file not found: ${opts.configPath}`);
    } else {
      try {
        const configData = configFileSchema.parse(JSON.parse(readFileSync(opts.configPath, "utf8")));
        const s = getSettings();

        if (configData.zotero != null) {
          saveZotero(zoteroConfigSchema.parse({ ...s.zotero, ...configData.zotero }));
          log.info({ module: "Config" }, `Config applied: zotero`);
        }

        if (configData.llmProviders != null) {
          saveLlmProviders(llmProvidersBodySchema.parse(configData.llmProviders));
          log.info({ module: "Config" }, `Config applied: llmProviders`);
        }
        if (configData.embedding != null) {
          saveEmbedding(embeddingBodySchema.parse({ ...s.embedding, ...configData.embedding }));
          log.info({ module: "Config" }, `Config applied: embedding`);
        }
        if (configData.reranker != null) {
          saveReranker(rerankerBodySchema.parse({ ...s.reranker, ...configData.reranker }));
          log.info({ module: "Config" }, `Config applied: reranker`);
        }
      } catch (err) {
        log.error({ module: "Config" }, `Failed to parse config: ${(err as Error).message}`);
      }
    }
  }

  // ── Startup status (brief — use `citemine settings show` for full config) ──

  {
    const s = getSettings();
    const enabledLlm = s.llmProviders.filter((p) => p.enabled !== false).length;
    log.info(
      { module: "Config" },
      `${enabledLlm} LLM providers, Embedding: ${s.embedding.model}, Reranker: ${s.reranker.model}`,
    );
    if (isReindexRequired()) {
      log.warn({ module: "Config" }, `Re-index required — embedding model changed (text cached, no re-OCR needed)`);
    }
  }

  void refreshModelCapabilities();
  const modelCapabilitiesTimer = setInterval(() => void refreshModelCapabilities(), MODEL_CAPABILITIES_REFRESH_MS);
  modelCapabilitiesTimer.unref();

  // ── Idle timeout tracking ──

  const idle = new IdleClock(idleTimeoutMs);
  const wrappedFetch: typeof app.fetch = (req, env, ctx) => {
    idle.touch();
    return app.fetch(req, env, ctx);
  };

  // ── Start HTTP server ──

  // Fix the build identity before listening, so /health reports the executable this daemon started from.
  await citemineBuildId();
  const server: ServerType = serve({ fetch: wrappedFetch, port, hostname });
  try {
    await once(server, "listening");
  } catch (cause) {
    const error = z.object({ code: z.literal("EADDRINUSE") }).safeParse(cause);
    if (!error.success) throw cause;
    if (opts?.autoPort !== true) {
      throw new StartupError(
        "PORT_IN_USE",
        `Port ${port} is in use. Close the program using it, or choose another port and try again.`,
        {
          cause,
        },
      );
    }
    log.warn({ module: "Daemon", port }, "Preferred port is occupied; selecting an available port");
    server.listen(0, hostname);
    await once(server, "listening");
  }
  port = z.object({ port: z.number().int().positive() }).parse(server.address()).port;
  log.info(`Server running on http://${hostname}:${port}`);
  reportStartup();
  reportMachine();
  reportPreviousCrash();

  // ── Port file ──

  const portFilePath = join(dataDir, "daemon.port");
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
  writeFileSync(portFilePath, String(port), "utf8");

  // ── Periodic cleanup ──

  const cleanupTimer = setInterval(() => {
    try {
      cleanupStaleQueries(getRunningTaskIds());
    } catch (err) {
      log.error({ module: "OrphanCleanup" }, `Periodic sweep failed: ${(err as Error).message}`);
    }
  }, 60_000);
  cleanupTimer.unref();

  // ── Idle timeout check ──

  const idleTimer =
    idleTimeoutMs === 0
      ? undefined
      : setInterval(() => {
          const result = idle.check(isDaemonBusy());
          if (result.action === "resumed") {
            log.info(
              { module: "Daemon" },
              `Idle check ran ${Math.round(result.suspendedMs / 1000)} s late (system suspend) — idle timer restarted`,
            );
          } else if (result.action === "shutdown") {
            log.info({ module: "Daemon" }, "Idle timeout reached — shutting down");
            void shutdown();
          }
        }, idle.intervalMs);
  idleTimer?.unref();

  // ── Graceful shutdown ──

  let shutdownCalled = false;

  async function shutdown(): Promise<void> {
    if (shutdownCalled) return;
    shutdownCalled = true;

    log.info({ module: "Daemon" }, "Shutting down");

    clearInterval(cleanupTimer);
    clearInterval(idleTimer);
    clearInterval(modelCapabilitiesTimer);

    // Stop accepting new connections. close() waits for open ones, and an SSE observer (a page
    // watching a run or follow-up) never ends on its own, so they are closed too.
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    if ("closeAllConnections" in server) server.closeAllConnections();
    await closed;

    // Cancel active background tasks first and give their onSettled hooks a brief window to persist
    // query_completed / cancelled outcomes, then drain native workers before closing telemetry.
    await cancelAllTasksAndWait(2_500);
    await Promise.allSettled([stopLocalExtractor(), stopDiscourseLabelling(), shutdownPlugins()]);
    stopRunUploads();
    await shutdownTelemetry();

    // Flush logger
    flushLogger();

    // Optimize + checkpoint + close SQLite
    try {
      sqlite.exec("PRAGMA optimize");
      sqlite.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      sqlite.close();
    } catch {
      /* best-effort */
    }

    // Delete port file
    try {
      unlinkSync(portFilePath);
    } catch {
      /* already gone */
    }

    process.exit(0);
  }

  // ── Wire shutdown route (registered in App.ts, callback injected here) ──

  setShutdownCallback(shutdown);

  // ── Signal handlers ──

  if (registerSignals) {
    process.on("SIGTERM", () => void shutdown());
    process.on("SIGINT", () => void shutdown());
  }

  return { port, shutdown };
}

// ensureDaemon lives in DaemonClient.ts — single implementation for CLI/MCP callers
