import { createWriteStream, mkdirSync, existsSync, readdirSync, unlinkSync, statSync } from "node:fs";
import { join } from "node:path";

const LOG_DIR = "data/logs";
const MAX_LOG_FILES = 7; // keep 7 days

/**
 * Override console.log/warn/error to tee output to a daily log file.
 * Call once at app startup (Entry.ts). All existing console.log calls
 * automatically get persisted without any code changes.
 */
export function setupLogging(): void {
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });

  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const logPath = join(LOG_DIR, `${today}.log`);
  const stream = createWriteStream(logPath, { flags: "a" });

  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  const ts = () => new Date().toISOString().slice(11, 23); // HH:mm:ss.SSS

  console.log = (...args: unknown[]) => {
    origLog(...args);
    stream.write(`${ts()} [INFO] ${formatArgs(args)}\n`);
  };

  console.warn = (...args: unknown[]) => {
    origWarn(...args);
    stream.write(`${ts()} [WARN] ${formatArgs(args)}\n`);
  };

  console.error = (...args: unknown[]) => {
    origError(...args);
    stream.write(`${ts()} [ERROR] ${formatArgs(args)}\n`);
  };

  // Rotate: delete old log files beyond MAX_LOG_FILES
  cleanOldLogs();

  origLog(`[Logger] Writing to ${logPath}`);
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
