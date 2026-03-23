import { createWriteStream, mkdirSync, existsSync, readdirSync, unlinkSync, statSync } from "node:fs";
import { join } from "node:path";

const LOG_DIR = "data/logs";
const MAX_LOG_FILES = 7; // keep 7 days

/** Log level shared across Logger and ProgressReporter. */
export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

const LOG_LEVELS: Record<LogLevel, number> = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
};

/** Minimum log level (from env, default INFO). Applies to DEBUG/INFO/WARN filtering. */
export const MIN_LOG_LEVEL: LogLevel = (process.env.LOG_LEVEL as LogLevel) || "INFO";

/** Check whether a given level passes the configured threshold. */
export function shouldLog(level: LogLevel): boolean {
  return LOG_LEVELS[level] >= LOG_LEVELS[MIN_LOG_LEVEL];
}

/**
 * Override console.log/warn/error/debug to tee output to a daily log file.
 * Call once at app startup (Entry.ts). All existing console.log calls
 * automatically get persisted without any code changes.
 *
 * Log level filtering is applied based on LOG_LEVEL env var.
 */
export function setupLogging(): void {
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });

  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const logPath = join(LOG_DIR, `${today}.log`);
  const stream = createWriteStream(logPath, { flags: "a" });

  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);
  const origDebug = console.debug?.bind(console) ?? console.log.bind(console);

  const ts = () => new Date().toISOString().slice(11, 23); // HH:mm:ss.SSS

  console.debug = (...args: unknown[]) => {
    if (!shouldLog("DEBUG")) return;
    origDebug(...args);
    stream.write(`${ts()} [DEBUG] ${formatArgs(args)}\n`);
  };

  console.log = (...args: unknown[]) => {
    if (!shouldLog("INFO")) return;
    origLog(...args);
    stream.write(`${ts()} [INFO] ${formatArgs(args)}\n`);
  };

  console.warn = (...args: unknown[]) => {
    if (!shouldLog("WARN")) return;
    origWarn(...args);
    stream.write(`${ts()} [WARN] ${formatArgs(args)}\n`);
  };

  // ERROR is never filtered — Node.js internals, third-party libs, and
  // unhandled-rejection handlers all rely on console.error being unconditional.
  console.error = (...args: unknown[]) => {
    origError(...args);
    stream.write(`${ts()} [ERROR] ${formatArgs(args)}\n`);
  };

  // Rotate: delete old log files beyond MAX_LOG_FILES
  cleanOldLogs();

  origLog(`[Logger] Writing to ${logPath} (level: ${MIN_LOG_LEVEL})`);
}

function formatArgs(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      if (a instanceof Error) return `${a.message}\n${a.stack ?? ""}`;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

function cleanOldLogs(): void {
  try {
    const files = readdirSync(LOG_DIR)
      .filter((f) => f.endsWith(".log"))
      .map((f) => ({ name: f, mtime: statSync(join(LOG_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);

    for (const file of files.slice(MAX_LOG_FILES)) {
      unlinkSync(join(LOG_DIR, file.name));
    }
  } catch {
    // ignore cleanup errors
  }
}
