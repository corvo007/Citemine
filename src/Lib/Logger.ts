/**
 * Structured logging with pino + AsyncLocalStorage context propagation.
 *
 * Exports:
 *   initLogger()        — call once at startup (Daemon.ts or CLI.ts)
 *   log                 — ALS-aware proxy logger (auto-injects requestId/queryId)
 *   out(text)           — data output to stdout + log file (not affected by --quiet/--silent)
 *   runWithLogContext()  — run a function with additional ALS-bound context
 *   logContext           — raw AsyncLocalStorage (for middleware integration)
 */

import pino from "pino";
import type { Logger, DestinationStream } from "pino";
import { AsyncLocalStorage } from "node:async_hooks";
import { createSplitStream } from "./SplitTransport";
import { sentryLogStream } from "@/Lib/Telemetry/LogBridge";
import { resolveDataDir } from "@/Lib/Paths";

// ─── AsyncLocalStorage ─────────────────────────────────────────────────────────

export const logContext = new AsyncLocalStorage<Map<string, unknown>>();

// ─── Logger instances ──────────────────────────────────────────────────────────

// Default: stderr-only pino so code running before initLogger() doesn't crash.
// initLogger() replaces these with the full multistream setup.
let baseLogger: Logger = pino({ level: "info" }, pino.destination(2));
let outputLogger: Logger = baseLogger;
let initialized = false;

// ─── Transport setup ───────────────────────────────────────────────────────────

async function createFileStream(logDir: string): Promise<DestinationStream> {
  const pinoRoll = await import("pino-roll");
  return pinoRoll.default({
    file: `${logDir}/app`,
    frequency: "daily",
    dateFormat: "yyyy-MM-dd",
    mkdir: true,
    limit: { count: 7 },
  });
}

// ─── initLogger ────────────────────────────────────────────────────────────────

export async function initLogger(opts: {
  mode: "api" | "cli";
  level?: string; // 'debug' | 'info' | 'warn' | 'error' | 'silent'
  logDir?: string; // default: '<resolved data directory>/logs'
}): Promise<void> {
  const level = opts.level ?? process.env["LOG_LEVEL"] ?? "info";
  const dataDir = resolveDataDir();
  const logDir = opts.logDir ?? `${dataDir}/logs`;

  // Terminal stream: pino-pretty → stderr (skips output-flagged messages)
  const terminalStream = createSplitStream();

  // File stream: JSON, daily rotation, keeps 7 days
  const fileStream = await createFileStream(logDir);

  // Multistream: both terminal and file receive all messages.
  // baseLogger level is 'debug' so the file captures everything;
  // terminal stream filtering is handled by SplitTransport + pino-pretty.
  // The third stream feeds crash reports (breadcrumbs, Sentry Logs); it does nothing while telemetry is off.
  const streams = pino.multistream([
    { stream: terminalStream, level: level as pino.Level },
    { stream: fileStream, level: "debug" as pino.Level },
    { stream: sentryLogStream(), level: "info" as pino.Level },
  ]);

  baseLogger = pino(
    {
      // Keep at 'debug' — the first gate must pass everything through.
      // Per-stream levels in multistream do the actual filtering:
      //   terminal stream: user-specified level (info/warn/silent)
      //   file stream: debug (captures everything)
      level: "debug",
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    streams,
  );

  // outputLogger: same level as baseLogger (debug) — out() always reaches file stream
  outputLogger = baseLogger;
  initialized = true;
}

/**
 * Logger for a worker thread: every record, at every level, goes to `destination` as one JSON
 * line, which the thread hands to the main thread's logger.
 */
export function initWorkerLogger(destination: DestinationStream): void {
  baseLogger = pino({ level: "debug" }, destination);
  outputLogger = baseLogger;
}

// ─── ALS Proxy Logger ──────────────────────────────────────────────────────────

/**
 * Module-level logger that automatically returns the request-scoped child
 * logger from AsyncLocalStorage, or falls back to baseLogger.
 *
 * Usage: `import { log } from "@/Lib/Logger"; log.info("msg");`
 */
export const log: Logger = new Proxy({} as Logger, {
  get(_target, prop, _receiver) {
    const store = logContext.getStore();
    const contextLogger = store?.get("logger") as Logger | undefined;
    const target = contextLogger ?? baseLogger;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- Proxy delegation to real pino Logger
    return Reflect.get(target, prop, target);
  },
});

// ─── Context injection ─────────────────────────────────────────────────────────

/**
 * Run a function with additional context bound to the ALS logger.
 * Nests: if already inside a context, creates a child of the current logger.
 */
export function runWithLogContext<T>(bindings: Record<string, unknown>, fn: () => T): T {
  const parent = (logContext.getStore()?.get("logger") as Logger | undefined) ?? baseLogger;
  // Filter out bindings the parent already has to avoid duplicate keys in JSON output
  const parentBindings = "bindings" in parent ? (parent.bindings() as Record<string, unknown>) : {};
  const newBindings: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(bindings)) {
    if (parentBindings[k] !== v) newBindings[k] = v;
  }
  const child = Object.keys(newBindings).length > 0 ? parent.child(newBindings) : parent;
  const store = new Map<string, unknown>();
  store.set("logger", child);
  return logContext.run(store, fn);
}

// ─── Data output ───────────────────────────────────────────────────────────────

/**
 * Write user-facing data to stdout (always visible, even with --silent).
 * Also writes to the log file for post-mortem analysis.
 *
 * Use for: search results, tables, DR reports, command confirmations.
 * Do NOT use for: progress messages, diagnostics, errors.
 */
export function out(text: string): void {
  process.stdout.write(text + "\n");
  // Only write to log file after initLogger() — before that there's no file stream
  if (initialized) outputLogger.info({ citemineOut: true }, text);
}

/** The context bound to the current request or task (requestId, queryId, taskId…), for telemetry events. */
export function currentLogBindings(): Record<string, unknown> {
  const logger = logContext.getStore()?.get("logger") as Logger | undefined;
  return logger?.bindings() ?? {};
}

/** Flush pino's async buffers. Call before process.exit() in CLI. */
export function flushLogger(): void {
  baseLogger.flush();
}

/**
 * Get the real pino Logger (not the ALS Proxy).
 * Use this when you need to call `.child()` — calling `.child()` on the Proxy
 * creates a child with the Proxy in its prototype chain, causing infinite recursion.
 */
export function getBaseLogger(): Logger {
  return baseLogger;
}
