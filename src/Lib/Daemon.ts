/**
 * Daemon — Reusable server lifecycle for all entry points.
 *
 * Called by: DevServer.ts (dev), CLI `serve`, Electron main process, SEA entry.
 * Owns: logger init → DB init → provider registration → HTTP serve →
 *       idle timeout → graceful shutdown → port file management.
 */

import { writeFileSync, unlinkSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { initLogger, log, flushLogger } from "@/Lib/Logger";
import { serve, type ServerType } from "@hono/node-server";
import { initializeDatabase } from "@/DB/Seed";
import { sqlite } from "@/DB/Client";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { llmProvidersBodySchema, embeddingBodySchema, rerankerBodySchema } from "@/Types/Settings";
import { refreshModelCapabilities } from "@/Lib/ModelCapabilities";
import { cleanupOrphanQueriesOnStartup, cleanupStaleQueries } from "@/Services/Query/QueryRepository";
import { getRunningTaskIds } from "@/Lib/Pipeline/TaskRegistry";
import { getSettings, saveLlmProviders, saveEmbedding, saveReranker, isReindexRequired } from "@/Services/Settings";
import { setContactEmail } from "@/Lib/HttpClient";
import { closeBrowser } from "@/Lib/Browser";
import { shutdownRenderPool } from "@/Providers/OCR/PdfRenderPool";
import { disposeModels } from "@/Providers/OCR/OnnxSessionManager";
import app, { setShutdownCallback } from "@/App";

// ─── Types ───

export interface DaemonHandle {
  /** Actual port the server is listening on. */
  port: number;
  /** Graceful shutdown — flush DB, delete port file, exit. */
  shutdown: () => Promise<void>;
}

export interface StartServerOpts {
  /** HTTP port. Default: env PORT ?? 3000 */
  port?: number;
  /** Data directory. Default: env CITEMINE_DATA_DIR ?? "data" */
  dataDir?: string;
  /** Log level. Default: env LOG_LEVEL ?? "info" */
  logLevel?: string;
  /** Idle timeout in ms. 0 = disabled (for dev/Electron). Default: 10 min */
  idleTimeoutMs?: number;
  /** Register SIGTERM/SIGINT handlers. Default: true. Set false for Electron. */
  registerSignals?: boolean;
  /** Path to JSON config file for deep merge into settings. */
  configPath?: string;
  /** Enable pipeline tracing. Writes trace files to data/traces/. Default: env TRACE ?? false */
  trace?: boolean;
}

// ─── startServer ───

export async function startServer(opts?: StartServerOpts): Promise<DaemonHandle> {
  const dataDir = opts?.dataDir ?? process.env["CITEMINE_DATA_DIR"] ?? "data";
  const port = opts?.port ?? Number(process.env["PORT"] ?? 3000);
  const logLevel = opts?.logLevel ?? process.env["LOG_LEVEL"] ?? "info";
  const idleTimeoutMs = opts?.idleTimeoutMs ?? 10 * 60 * 1000;
  const registerSignals = opts?.registerSignals ?? true;

  if (opts?.trace === true) process.env["TRACE"] = "1";

  // Set data dir for DB/Client.ts. NOTE: DB/Client.ts reads this env var at import time
  // (static import, module-scope singleton). For forked daemon processes this works because
  // ensureDaemon() passes the env var before spawning. For in-process callers (Electron),
  // set CITEMINE_DATA_DIR before importing any @/DB/* module.
  process.env["CITEMINE_DATA_DIR"] = dataDir;

  // ── Init sequence ──

  await initLogger({ mode: "api", level: logLevel, logDir: join(dataDir, "logs") });

  process.on("unhandledRejection", (reason) => {
    log.error(
      { module: "Process" },
      `Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`,
    );
  });
  process.on("uncaughtException", (err) => {
    log.error({ module: "Process" }, `Uncaught exception: ${err.stack ?? err.message}`);
    process.exit(1);
  });

  await initializeDatabase();
  registerAllProviders();

  const orphaned = cleanupOrphanQueriesOnStartup();
  if (orphaned > 0) log.info({ module: "Startup" }, `Cancelled ${orphaned} orphan query(s) from previous session`);

  // ── Inject contact email into HttpClient for polite-pool UA ──
  setContactEmail(getSettings().contactEmail);

  // ── CITEMINE_API_KEY: create/update SiliconFlow provider + Embedding + Reranker ──

  const apiKey = process.env["CITEMINE_API_KEY"];
  if (apiKey != null && apiKey.length > 0) {
    const SILICONFLOW_PROVIDER_NAME = "SiliconFlow";
    const SILICONFLOW_HOST = "https://api.siliconflow.cn/v1";
    const s = getSettings();

    // LLM: create or update the "SiliconFlow" provider, don't touch others
    const existingIdx = s.llmProviders.findIndex((p) => p.name === SILICONFLOW_PROVIDER_NAME);
    const existing = existingIdx >= 0 ? s.llmProviders[existingIdx] : undefined;
    const sfProvider = {
      id: existing?.id ?? `prov_siliconflow`,
      name: SILICONFLOW_PROVIDER_NAME,
      type: "openai" as const,
      apiHost: SILICONFLOW_HOST,
      apiKey,
      enabled: true,
      models: existing?.models ?? [
        {
          id: "sf_deepseek_v3",
          name: "DeepSeek V3.2",
          model: "deepseek-ai/DeepSeek-V3.2",
          maxTokens: 8192,
          temperature: 0.3,
        },
      ],
    };
    const providers =
      existingIdx >= 0
        ? s.llmProviders.map((p, i) => (i === existingIdx ? sfProvider : p))
        : [...s.llmProviders, sfProvider];
    saveLlmProviders(providers);

    // Embedding: point to SiliconFlow (must set provider type to avoid vLLM messages format)
    saveEmbedding({
      ...s.embedding,
      provider: "siliconflow",
      baseUrl: SILICONFLOW_HOST,
      apiKey,
      model: s.embedding.model === "Qwen/Qwen3-VL-Embedding-2B" ? "Qwen/Qwen3-Embedding-4B" : s.embedding.model,
    });

    // Reranker: point to SiliconFlow (must set provider type to avoid vLLM /score format)
    saveReranker({
      ...s.reranker,
      provider: "siliconflow",
      baseUrl: SILICONFLOW_HOST,
      apiKey,
      model: s.reranker.model === "Qwen/Qwen3-Reranker-0.6B" ? "Qwen/Qwen3-Reranker-8B" : s.reranker.model,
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
        const configData = JSON.parse(readFileSync(opts.configPath, "utf8")) as Record<string, unknown>;
        const s = getSettings();

        if (configData.llmProviders != null) {
          saveLlmProviders(llmProvidersBodySchema.parse(configData.llmProviders));
          log.info({ module: "Config" }, `Config applied: llmProviders`);
        }
        if (configData.embedding != null) {
          saveEmbedding(
            embeddingBodySchema.parse({ ...s.embedding, ...(configData.embedding as Record<string, unknown>) }),
          );
          log.info({ module: "Config" }, `Config applied: embedding`);
        }
        if (configData.reranker != null) {
          saveReranker(
            rerankerBodySchema.parse({ ...s.reranker, ...(configData.reranker as Record<string, unknown>) }),
          );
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

  // ── Idle timeout tracking ──

  let lastActivity = Date.now();
  const wrappedFetch: typeof app.fetch = (req, env, ctx) => {
    lastActivity = Date.now();
    return app.fetch(req, env, ctx);
  };

  // ── Start HTTP server ──

  const server: ServerType = serve({ fetch: wrappedFetch, port, hostname: "127.0.0.1" });
  log.info(`Server running on http://localhost:${port}`);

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

  const idleTimer = setInterval(() => {
    if (idleTimeoutMs === 0) return;
    const hasRunningTasks = getRunningTaskIds().size > 0;
    if (!hasRunningTasks && Date.now() - lastActivity > idleTimeoutMs) {
      log.info({ module: "Daemon" }, "Idle timeout reached — shutting down");
      void shutdown();
    }
  }, 30_000);
  idleTimer.unref();

  // ── Graceful shutdown ──

  let shutdownCalled = false;

  async function shutdown(): Promise<void> {
    if (shutdownCalled) return;
    shutdownCalled = true;

    log.info({ module: "Daemon" }, "Shutting down");

    clearInterval(cleanupTimer);
    clearInterval(idleTimer);

    // Stop accepting new connections
    await new Promise<void>((resolve) => server.close(() => resolve()));

    // Cleanup singleton resources (browser, render workers, ONNX sessions)
    await Promise.allSettled([closeBrowser(), shutdownRenderPool(), disposeModels()]);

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
