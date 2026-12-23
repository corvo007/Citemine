import { readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import { resolveDataDir } from "@/Lib/Paths";
import { getDaemonAbout } from "@/Lib/Server/About";
import { daemonExitLogPath, daemonStderrPath, readTailInfo } from "@/Lib/Server/DaemonExit";
import { formatExitCode } from "@/Lib/Server/ExitCode";
import { formatDaemonLogEntry, formatLocalIsoTimestamp } from "@/Lib/Server/LogFormat";
import { createLogRedactor, stripAnsi, type LogRedactor } from "@/Lib/Server/LogRedaction";
import { QUIET_POLL_PATHS } from "@/Lib/Server/RequestLogger";
import { getDaemonEnvironment } from "@/Lib/Server/Version";
import {
  daemonDiagnosticsExportSchema,
  daemonExitSchema,
  daemonLogsResponseSchema,
  type DaemonDiagnosticsExport,
  type DaemonLogEntry,
  type DaemonLogLevel,
  type DaemonLogLevelFilter,
  type DaemonLogSource,
  type DaemonLogsResponse,
} from "@/Types/Daemon";

const VIEWER_APP_LOG_READ_BYTES = 2 * 1024 * 1024;
const EXPORT_APP_LOG_READ_BYTES = 8 * 1024 * 1024;
const VIEWER_STDERR_READ_BYTES = 64 * 1024;
const EXPORT_STDERR_READ_BYTES = 256 * 1024;
const EXIT_READ_BYTES = 128 * 1024;

const EXPORT_MAX_APP_FILES = 2;
const EXPORT_WARN_ERROR_LIMIT = 500;
const EXPORT_REQUEST_LIMIT = 2000;
const EXPORT_STDERR_LIMIT = 1000;
const EXPORT_EXIT_LIMIT = 20;

/** The summary lines RequestLogger writes once per request. */
const REQUEST_SUMMARY_MESSAGES = new Set(["request complete", "request error", "request failed"]);

const pinoLineSchema = z
  .object({
    level: z.union([z.number(), z.string()]).optional(),
    time: z.union([z.string(), z.number()]).optional(),
    module: z.string().optional(),
    msg: z.string().optional(),
    err: z.unknown().optional(),
    error: z.unknown().optional(),
    method: z.string().optional(),
    path: z.string().optional(),
    status: z.number().optional(),
    durationMs: z.number().optional(),
  })
  .passthrough();

/** JSON.parse for a log line: null when the line is not JSON (a sliced first line, raw output). */
function parseJsonLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

function mapPinoLevel(raw: number | string | undefined): DaemonLogLevel {
  if (typeof raw === "number") {
    if (raw >= 60) return "fatal";
    if (raw >= 50) return "error";
    if (raw >= 40) return "warn";
    if (raw >= 30) return "info";
    return "debug";
  }
  const lower = raw?.toLowerCase();
  if (lower === "fatal" || lower === "error" || lower === "warn" || lower === "info" || lower === "debug") {
    return lower;
  }
  return "raw";
}

function levelMatchesFilter(level: DaemonLogLevel, filter: DaemonLogLevelFilter): boolean {
  if (filter === "all") return true;
  if (filter === "warn") return level === "warn" || level === "error" || level === "fatal";
  return level === "error" || level === "fatal";
}

const errorObjectSchema = z.object({
  message: z.string().optional(),
  stack: z.string().optional(),
});

function summarizeExtraError(parsed: z.infer<typeof pinoLineSchema>): { detail: string | null; stack: string | null } {
  if (typeof parsed.error === "string" && parsed.error.trim().length > 0) {
    return { detail: parsed.error.trim(), stack: null };
  }
  if (typeof parsed.err === "string" && parsed.err.trim().length > 0) {
    return { detail: parsed.err.trim(), stack: null };
  }
  const errObj = errorObjectSchema.safeParse(parsed.err);
  if (errObj.success) {
    const detail = errObj.data.message?.trim() ?? "";
    const stack = errObj.data.stack?.trim() ?? "";
    return { detail: detail.length > 0 ? detail : null, stack: stack.length > 0 ? stack : null };
  }
  return { detail: null, stack: null };
}

/** A log line parsed without redaction: only the lines a caller keeps are redacted (redactAppLine). */
interface ParsedAppLine {
  entry: DaemonLogEntry;
  stack: string | null;
  /** A RequestLogger summary line ("request complete" and the like). */
  isRequest: boolean;
  isNoisyPoll: boolean;
}

function parseAppLogLine(line: string): ParsedAppLine {
  const stripped = stripAnsi(line);
  const parsed = pinoLineSchema.safeParse(parseJsonLine(stripped));
  if (!parsed.success) {
    const entry: DaemonLogEntry = { time: null, level: "raw", module: null, message: stripped };
    return { entry, stack: null, isRequest: false, isNoisyPoll: false };
  }
  const data = parsed.data;
  const time =
    typeof data.time === "string"
      ? data.time
      : typeof data.time === "number"
        ? new Date(data.time).toISOString()
        : null;
  const { method, path, status } = data;
  const isRequest = data.msg != null && REQUEST_SUMMARY_MESSAGES.has(data.msg) && method != null && path != null;
  const baseMsg =
    data.msg != null && data.msg.length > 0
      ? data.msg
      : method != null && path != null
        ? `${method} ${path}`
        : stripped;
  const reqSuffix = isRequest
    ? ` — ${method} ${path}${status != null ? ` (${status})` : ""}${data.durationMs != null ? ` ${data.durationMs}ms` : ""}`
    : "";
  const { detail: errDetail, stack } = summarizeExtraError(data);
  const errSuffix = errDetail != null && !baseMsg.includes(errDetail) ? ` — ${errDetail}` : "";
  return {
    entry: {
      time,
      level: mapPinoLevel(data.level),
      module: data.module ?? null,
      message: `${baseMsg}${reqSuffix}${errSuffix}`,
    },
    stack,
    isRequest,
    isNoisyPoll: isRequest && path != null && QUIET_POLL_PATHS.has(path) && (status == null || status < 400),
  };
}

function redactEntry(entry: DaemonLogEntry, redact: LogRedactor): DaemonLogEntry {
  return { ...entry, message: redact(entry.message) };
}

function redactAppLine(item: ParsedAppLine, redact: LogRedactor): ParsedAppLine {
  return { ...item, entry: redactEntry(item.entry, redact), stack: item.stack != null ? redact(item.stack) : null };
}

function parseExitLogLine(line: string): DaemonLogEntry {
  const stripped = stripAnsi(line);
  const parsed = daemonExitSchema.safeParse(parseJsonLine(stripped));
  if (!parsed.success) return { time: null, level: "raw", module: "Supervisor", message: stripped };
  const exit = parsed.data;
  const cause =
    exit.exitCode != null
      ? `exit code ${formatExitCode(exit.exitCode)}`
      : exit.signal != null
        ? `signal ${exit.signal}`
        : "failed to start";
  const tailSnippet = exit.stderrTail.trim().split(/\r?\n/).slice(-3).join(" | ");
  const message = tailSnippet.length > 0 ? `${cause} — ${tailSnippet}` : cause;
  return { time: exit.exitedAt, level: "error", module: "Supervisor", message };
}

function parseStderrLine(line: string): DaemonLogEntry {
  const message = stripAnsi(line);
  const level: DaemonLogLevel = /\b(FATAL|ERROR)\b|Error:/i.test(message)
    ? "error"
    : /\bWARN\b/i.test(message)
      ? "warn"
      : "raw";
  return { time: null, level, module: "stderr", message };
}

function isEnoent(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}

function listRecentAppLogPaths(maxCount: number): string[] {
  const logDir = join(resolveDataDir(), "logs");
  let names: string[];
  try {
    names = readdirSync(logDir);
  } catch (err) {
    if (isEnoent(err)) return [];
    throw err;
  }

  const candidates: Array<{ name: string; fullPath: string; mtimeMs: number }> = [];
  for (const name of names) {
    if (!/^app\.\d{4}-\d{2}-\d{2}\.\d+\.log$/.test(name)) continue;
    const fullPath = join(logDir, name);
    try {
      const stat = statSync(fullPath);
      candidates.push({ name, fullPath, mtimeMs: stat.mtimeMs });
    } catch (err) {
      // Log rotation can delete a file between readdirSync and statSync.
      if (!isEnoent(err)) throw err;
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  return candidates.slice(0, maxCount).map((entry) => entry.fullPath);
}

function resolveLogSourceFile(source: DaemonLogSource): { path: string | null; maxBytes: number } {
  if (source === "app") return { path: listRecentAppLogPaths(1)[0] ?? null, maxBytes: VIEWER_APP_LOG_READ_BYTES };
  if (source === "stderr") return { path: daemonStderrPath(), maxBytes: VIEWER_STDERR_READ_BYTES };
  return { path: daemonExitLogPath(), maxBytes: EXIT_READ_BYTES };
}

function readLogLines(filePath: string, maxBytes: number): { exists: boolean; lines: string[]; truncated: boolean } {
  const { exists, content, truncated } = readTailInfo(filePath, maxBytes);
  if (!exists) return { exists: false, lines: [], truncated: false };
  const split = content.split(/\r?\n/);
  // When reading from the middle of a file, drop the first potentially sliced line.
  if (truncated && split.length > 1) split.shift();
  const lines = split.filter((line) => line.trim().length > 0);
  return { exists: true, lines, truncated };
}

/** `secrets`: the credential values configured on this machine, redacted by value. */
export async function readDaemonLogs(opts: {
  source: DaemonLogSource;
  level: DaemonLogLevelFilter;
  limit: number;
  secrets: readonly string[];
}): Promise<DaemonLogsResponse> {
  const environment = await getDaemonEnvironment();
  const { path: filePath, maxBytes } = resolveLogSourceFile(opts.source);
  if (filePath == null) {
    return daemonLogsResponseSchema.parse({
      environment,
      source: opts.source,
      fileName: null,
      entries: [],
      totalLines: 0,
      truncated: false,
    });
  }

  const { exists, lines, truncated: byteTruncated } = readLogLines(filePath, maxBytes);
  if (!exists) {
    return daemonLogsResponseSchema.parse({
      environment,
      source: opts.source,
      fileName: null,
      entries: [],
      totalLines: 0,
      truncated: false,
    });
  }

  let entriesPool: DaemonLogEntry[];
  if (opts.source === "app") {
    entriesPool = lines
      .map(parseAppLogLine)
      .filter((item) => !item.isNoisyPoll && levelMatchesFilter(item.entry.level, opts.level))
      .map((item) => item.entry);
  } else if (opts.source === "exit") {
    entriesPool = lines.map(parseExitLogLine);
  } else {
    entriesPool = lines.map(parseStderrLine);
  }

  // Redact only what is returned: redaction costs far more than parsing.
  const redact = createLogRedactor(opts.secrets);
  const entries = entriesPool.slice(-opts.limit).map((entry) => redactEntry(entry, redact));

  return daemonLogsResponseSchema.parse({
    environment,
    source: opts.source,
    fileName: basename(filePath),
    entries,
    totalLines: entriesPool.length,
    truncated: byteTruncated || entriesPool.length > opts.limit,
  });
}

function formatExportEntryWithStack(item: ParsedAppLine): string {
  const header = formatDaemonLogEntry(item.entry);
  if (item.stack == null) return header;
  const indented = item.stack
    .split(/\r?\n/)
    .map((line) => `    ${line}`)
    .join("\n");
  return `${header}\n${indented}`;
}

/**
 * The file a user attaches to a bug report: environment, unclean exits, stderr, warnings and errors, and
 * request records. Other events (paper titles, queries, evidence) stay out. `secrets` as for readDaemonLogs.
 */
export async function buildDiagnosticsBundle(secrets: readonly string[]): Promise<DaemonDiagnosticsExport> {
  const about = await getDaemonAbout();
  const { environment, license, repositoryUrl, dependencies, paths } = about;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const fileName = `citemine-diagnostics-${stamp}.txt`;

  // Read up to the 2 most recent app logs (chronological order: older -> newer) so diagnostics
  // stay useful right after midnight rotation or a restart.
  const appFilesNewestFirst = listRecentAppLogPaths(EXPORT_MAX_APP_FILES);
  const appFiles = [...appFilesNewestFirst].reverse();
  const appFileNames: string[] = [];
  const allParsedApp: ParsedAppLine[] = [];
  let remainingBytes = EXPORT_APP_LOG_READ_BYTES;

  // Give priority budget to the newest file first, then use remaining budget for the previous file.
  const perFileLines = new Map<string, string[]>();
  for (const filePath of appFilesNewestFirst) {
    if (remainingBytes <= 0) break;
    const { exists, lines } = readLogLines(filePath, remainingBytes);
    if (!exists) continue;
    perFileLines.set(filePath, lines);
    const approxBytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line, "utf8") + 1, 0);
    remainingBytes = Math.max(0, remainingBytes - approxBytes);
  }
  for (const filePath of appFiles) {
    const lines = perFileLines.get(filePath);
    if (lines == null) continue;
    appFileNames.push(basename(filePath));
    for (const line of lines) allParsedApp.push(parseAppLogLine(line));
  }

  let omittedPollCount = 0;
  const requestEntries: ParsedAppLine[] = [];
  const warnErrorEntries: ParsedAppLine[] = [];
  for (const item of allParsedApp) {
    if (item.isNoisyPoll) {
      omittedPollCount += 1;
      continue;
    }
    if (item.isRequest) requestEntries.push(item);
    if (item.entry.level === "warn" || item.entry.level === "error" || item.entry.level === "fatal") {
      warnErrorEntries.push(item);
    }
  }

  // Redact only what goes into the file: redaction costs far more than parsing.
  const redact = createLogRedactor(secrets);
  const exportedWarnErrors = warnErrorEntries
    .slice(-EXPORT_WARN_ERROR_LIMIT)
    .map((item) => redactAppLine(item, redact));
  const exportedRequests = requestEntries.slice(-EXPORT_REQUEST_LIMIT).map((item) => redactAppLine(item, redact));

  const stderrPath = daemonStderrPath();
  const stderrRead = readLogLines(stderrPath, EXPORT_STDERR_READ_BYTES);
  const stderrEntries = stderrRead.lines
    .slice(-EXPORT_STDERR_LIMIT)
    .map((line) => redactEntry(parseStderrLine(line), redact));

  const exitPath = daemonExitLogPath();
  const exitRead = readLogLines(exitPath, EXIT_READ_BYTES);
  const exitEntries = exitRead.lines
    .slice(-EXPORT_EXIT_LIMIT)
    .map((line) => redactEntry(parseExitLogLine(line), redact));

  const buildMetaParts = [
    ...(environment.commitHash != null ? [environment.commitHash] : []),
    environment.runtimeMode,
    ...(environment.build != null ? [`build ${environment.build}`] : []),
  ];
  const versionSummary = `${environment.version} (${buildMetaParts.join(", ")})`;

  const appHeaderNote = [
    appFileNames.length > 0 ? appFileNames.join(" -> ") : "none",
    `last ${exportedRequests.length} of ${requestEntries.length} requests`,
    ...(omittedPollCount > 0 ? [`${omittedPollCount} 2xx poll requests omitted`] : []),
  ].join(", ");

  const sections: string[] = [
    "=== CiteMine Diagnostics Bundle (Redacted) ===",
    `Exported at:  ${formatLocalIsoTimestamp(now, false)}`,
    `Version:      ${versionSummary}`,
    `Commit:       ${environment.commitHash ?? "(unknown)"}`,
    `Built at:     ${environment.builtAt ?? "(live dev)"}`,
    `Runtime mode: ${environment.runtimeMode}`,
    `Build ID:     ${environment.build ?? "(none)"}`,
    `License:      ${license}`,
    `Repository:   ${repositoryUrl}`,
    `Platform:     ${environment.platform} ${environment.arch} (OS ${environment.osRelease})`,
    `Node:         ${environment.nodeVersion}`,
    "Note:         API keys, tokens, and passwords have been automatically redacted.",
    "              Only warnings, errors and request records are included.",
    "",
    "=== Core Dependencies ===",
    ...dependencies.map((dep) => `- ${dep.name}: ${dep.version}`),
    "",
    "=== Local Paths ===",
    `Data dir:     ${paths.dataDir}`,
    `Database:     ${paths.databasePath}`,
    `Log dir:      ${paths.logDir}`,
    `Resources:    ${paths.resourcesDir}`,
    `Executable:   ${paths.execPath}`,
    "",
    `=== Unclean Daemon Exits (${exitRead.exists ? basename(exitPath) : "none"}, ${exitEntries.length} entries) ===`,
    exitEntries.length > 0 ? exitEntries.map(formatDaemonLogEntry).join("\n") : "(no unexpected exits recorded)",
    "",
    `=== Daemon Stderr (${stderrRead.exists ? basename(stderrPath) : "none"}, ${stderrEntries.length} lines) ===`,
    stderrEntries.length > 0 ? stderrEntries.map((entry) => entry.message).join("\n") : "(empty)",
    "",
    `=== Warnings & Errors (${exportedWarnErrors.length} of ${warnErrorEntries.length}, with stack traces) ===`,
    exportedWarnErrors.length > 0
      ? exportedWarnErrors.map(formatExportEntryWithStack).join("\n")
      : "(no warnings or errors recorded)",
    "",
    `=== Requests (${appHeaderNote}) ===`,
    exportedRequests.length > 0
      ? exportedRequests.map((item) => formatDaemonLogEntry(item.entry)).join("\n")
      : "(empty)",
    "",
  ];

  return daemonDiagnosticsExportSchema.parse({
    fileName,
    content: sections.join("\n"),
    environment,
  });
}
