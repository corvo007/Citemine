import { readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { createRedactor, credentialRules, type Rules } from "@visulima/redact";
import { z } from "zod";
import { resolveDataDir } from "@/Lib/Paths";
import { getDaemonAbout } from "@/Lib/Server/About";
import { daemonExitLogPath, daemonStderrPath, readTailInfo } from "@/Lib/Server/DaemonExit";
import { formatDaemonLogEntry } from "@/Lib/Server/LogFormat";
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

export { getDaemonEnvironment };

const ANSI_ESCAPE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;
const VIEWER_APP_LOG_READ_BYTES = 2 * 1024 * 1024;
const EXPORT_APP_LOG_READ_BYTES = 8 * 1024 * 1024;
const VIEWER_STDERR_READ_BYTES = 64 * 1024;
const EXPORT_STDERR_READ_BYTES = 256 * 1024;
const EXIT_READ_BYTES = 128 * 1024;

const EXPORT_MAX_APP_FILES = 2;
const EXPORT_WARN_ERROR_LIMIT = 500;
const EXPORT_APP_LOG_LIMIT = 2000;
const EXPORT_STDERR_LIMIT = 1000;
const EXPORT_EXIT_LIMIT = 20;

const QUIET_POLL_PATHS = new Set(["/health", "/api/daemon/logs", "/api/browser-connector/next"]);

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

// Drop bare 32/40-char alnum/hex patterns that match S2 paper IDs, git SHAs, or paths,
// and drop narrower Bearer/basic_auth patterns replaced by fuller rules below.
const BASE_CREDENTIAL_RULES: Rules = credentialRules.filter((rule) => {
  if (typeof rule !== "object" || rule == null) return true;
  if (rule.key === "apikey" || rule.key === "awskey" || rule.key === "crypto" || rule.key === "basic_auth") {
    return false;
  }
  if (rule.key === "token" && rule.pattern != null && String(rule.pattern).includes("Bearer")) {
    return false;
  }
  return true;
});

const REDACTION_RULES: Rules = [
  ...BASE_CREDENTIAL_RULES,
  // Sensitive object keys & URL query parameter names (handled structurally by @visulima/redact).
  // Directory paths and local usernames are intentionally preserved because path characters
  // (non-ASCII, spaces, OneDrive paths) are frequently the root cause of runtime issues.
  { key: "apikey", replacement: "<redacted>" },
  { key: "api_key", replacement: "<redacted>" },
  { key: "api-key", replacement: "<redacted>" },
  { key: "x-api-key", replacement: "<redacted>" },
  { key: "authorization", replacement: "<redacted>" },
  { key: "access_token", replacement: "<redacted>" },
  { key: "refresh_token", replacement: "<redacted>" },
  { key: "id_token", replacement: "<redacted>" },
  { key: "insttoken", replacement: "<redacted>" },
  { key: "easyscholarsecret", replacement: "<redacted>" },
  { key: "hostname", replacement: "<redacted>" },
  // Bearer tokens (including trailing Base64 '=' padding) and Basic Auth headers.
  {
    deep: true,
    key: "bearer_header",
    pattern: /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i,
    replacement: "Bearer <redacted>",
  },
  {
    deep: true,
    key: "basic_header",
    pattern: /Basic\s+[A-Za-z0-9+/=]{8,}/i,
    replacement: "Basic <redacted>",
  },
  // URL embedded credentials: https://user:pass@host
  {
    deep: true,
    key: "url_userinfo",
    pattern: /https?:\/\/[^\s/@"'`<>]+:[^\s/@"'`<>]+@/i,
    replacement: (value) => String(value).replace(/^(https?:\/\/)[^@]+@$/i, "$1<redacted>@"),
  },
  // Known API key prefixes (OpenAI/SiliconFlow/Anthropic, Google, GitHub, HuggingFace, GitLab, Slack).
  {
    deep: true,
    key: "prefixed_api_key",
    pattern:
      /\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/,
    replacement: "<redacted-key>",
  },
  // Inline key=value / key: value in raw text (excludes booleans/null/numbers to avoid mangling benign logs).
  {
    deep: true,
    key: "inline_secret_kv",
    pattern:
      /\b(api[_-]?key|x-api-key|authorization|access[_-]?token|refresh[_-]?token|instToken|easyScholarSecret|password|secret)\s*[:=]\s*(?!(?:true|false|null|undefined|none|empty|\d+(?:\.\d+)?)\b)([^\s"',;&}\]]{8,})/i,
    replacement: (value) => String(value).replace(/([:=]\s*).+$/, "$1<redacted>"),
  },
  // Inline token=... only when the value looks credential-like (has digits/symbols or >= 20 chars),
  // avoiding false positives on prose like "token: unexpected_eof".
  {
    deep: true,
    key: "inline_token_kv",
    pattern: /\b(token)\s*[:=]\s*(?=[A-Za-z0-9._~+/=-]*(?:\d|[+/=._-]{2}|[A-Za-z0-9]{20}))([^\s"',;&}\]]{10,})/i,
    replacement: (value) => String(value).replace(/([:=]\s*).+$/, "$1<redacted>"),
  },
];

const scrub = createRedactor(REDACTION_RULES);

const URL_QUERY_KEY_PARAM = /([?&]key=)([^&#\s"'`<>\\]+)/gi;

/** Strip ANSI escape sequences before parsing or redacting. */
function stripAnsi(input: string): string {
  return input.replace(ANSI_ESCAPE, "");
}

function redactUrlQueryKeys(value: unknown): unknown {
  if (typeof value === "string") return value.replace(URL_QUERY_KEY_PARAM, "$1<redacted>");
  if (Array.isArray(value)) return value.map(redactUrlQueryKeys);
  if (value != null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactUrlQueryKeys(v)]));
  }
  return value;
}

/**
 * Redact secrets and hostnames from arbitrary plain text before logs leave local disk
 * (viewer, exported diagnostic file, or prefilled GitHub issue). Directory paths are kept.
 */
export function redactLogText(input: string): string {
  return scrub(stripAnsi(input)).replace(URL_QUERY_KEY_PARAM, "$1<redacted>");
}

function redactStructuredValue(value: unknown): unknown {
  if (typeof value === "string") return redactLogText(value);
  return redactUrlQueryKeys(scrub(value));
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

interface ParsedAppLine {
  entry: DaemonLogEntry;
  stack: string | null;
  isNoisyPoll: boolean;
}

function isNoisyPollRequest(data: z.infer<typeof pinoLineSchema>): boolean {
  return (
    data.msg === "request complete" &&
    data.path != null &&
    QUIET_POLL_PATHS.has(data.path) &&
    (data.status == null || data.status < 400)
  );
}

function parseAppLogLineDetailed(line: string): ParsedAppLine {
  const stripped = stripAnsi(line);
  try {
    const rawJson: unknown = JSON.parse(stripped);
    if (rawJson != null && typeof rawJson === "object" && !Array.isArray(rawJson)) {
      const redactedJson = redactStructuredValue(rawJson);
      const parsed = pinoLineSchema.safeParse(redactedJson);
      if (parsed.success) {
        const data = parsed.data;
        const cleanJson = JSON.stringify(redactedJson);
        const level = mapPinoLevel(data.level);
        const time =
          typeof data.time === "string"
            ? data.time
            : typeof data.time === "number"
              ? new Date(data.time).toISOString()
              : null;
        const moduleName = data.module ?? null;
        const baseMsg =
          data.msg != null && data.msg.length > 0
            ? data.msg
            : data.method != null && data.path != null
              ? `${data.method} ${data.path}`
              : cleanJson;
        const reqSuffix =
          data.method != null && data.path != null && data.msg === "request complete"
            ? ` — ${data.method} ${data.path}${data.status != null ? ` (${data.status})` : ""}${
                data.durationMs != null ? ` ${data.durationMs}ms` : ""
              }`
            : "";
        const { detail: errDetail, stack } = summarizeExtraError(data);
        const errSuffix = errDetail != null && !baseMsg.includes(errDetail) ? ` — ${errDetail}` : "";
        return {
          entry: {
            time,
            level,
            module: moduleName,
            message: redactLogText(`${baseMsg}${reqSuffix}${errSuffix}`),
            raw: cleanJson,
          },
          stack: stack != null ? redactLogText(stack) : null,
          isNoisyPoll: isNoisyPollRequest(data),
        };
      }
    }
  } catch {
    // Non-JSON line (e.g., partial head after tail read or raw output): fall through to raw display.
  }
  const clean = redactLogText(stripped);
  return {
    entry: {
      time: null,
      level: "raw",
      module: null,
      message: clean,
      raw: clean,
    },
    stack: null,
    isNoisyPoll: false,
  };
}

function parseExitLogLine(line: string): DaemonLogEntry {
  const stripped = stripAnsi(line);
  try {
    const rawJson: unknown = JSON.parse(stripped);
    if (rawJson != null && typeof rawJson === "object" && !Array.isArray(rawJson)) {
      const redactedJson = redactStructuredValue(rawJson);
      const parsed = daemonExitSchema.safeParse(redactedJson);
      if (parsed.success) {
        const exit = parsed.data;
        const cause =
          exit.exitCode != null
            ? `exit code ${exit.exitCode}`
            : exit.signal != null
              ? `signal ${exit.signal}`
              : "failed to start";
        const tailSnippet = exit.stderrTail.trim().split(/\r?\n/).slice(-3).join(" | ");
        const message = tailSnippet.length > 0 ? `${cause} — ${tailSnippet}` : cause;
        return {
          time: exit.exitedAt,
          level: "error",
          module: "Supervisor",
          message: redactLogText(message),
          raw: JSON.stringify(redactedJson),
        };
      }
    }
  } catch {
    // Fall through to raw display when an exit line cannot be parsed.
  }
  const clean = redactLogText(stripped);
  return {
    time: null,
    level: "raw",
    module: "Supervisor",
    message: clean,
    raw: clean,
  };
}

function parseStderrLine(line: string): DaemonLogEntry {
  const clean = redactLogText(line);
  const level: DaemonLogLevel = /\b(FATAL|ERROR)\b|Error:/i.test(clean)
    ? "error"
    : /\bWARN\b/i.test(clean)
      ? "warn"
      : "raw";
  return {
    time: null,
    level,
    module: "stderr",
    message: clean,
    raw: clean,
  };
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

export async function readDaemonLogs(opts: {
  source: DaemonLogSource;
  level: DaemonLogLevelFilter;
  limit: number;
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
      .map(parseAppLogLineDetailed)
      .filter((item) => !item.isNoisyPoll && levelMatchesFilter(item.entry.level, opts.level))
      .map((item) => item.entry);
  } else if (opts.source === "exit") {
    entriesPool = lines.map(parseExitLogLine);
  } else {
    entriesPool = lines.map(parseStderrLine);
  }

  const entries = entriesPool.slice(-opts.limit);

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

export async function buildDiagnosticsBundle(): Promise<DaemonDiagnosticsExport> {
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
    for (const line of lines) allParsedApp.push(parseAppLogLineDetailed(line));
  }

  let omittedPollCount = 0;
  const signalAppEntries: ParsedAppLine[] = [];
  const warnErrorEntries: ParsedAppLine[] = [];
  for (const item of allParsedApp) {
    if (item.isNoisyPoll) {
      omittedPollCount += 1;
      continue;
    }
    signalAppEntries.push(item);
    if (item.entry.level === "warn" || item.entry.level === "error" || item.entry.level === "fatal") {
      warnErrorEntries.push(item);
    }
  }

  const exportedWarnErrors = warnErrorEntries.slice(-EXPORT_WARN_ERROR_LIMIT);
  const exportedAppLogs = signalAppEntries.slice(-EXPORT_APP_LOG_LIMIT);

  const stderrPath = daemonStderrPath();
  const stderrRead = readLogLines(stderrPath, EXPORT_STDERR_READ_BYTES);
  const stderrEntries = stderrRead.lines.map(parseStderrLine).slice(-EXPORT_STDERR_LIMIT);

  const exitPath = daemonExitLogPath();
  const exitRead = readLogLines(exitPath, EXIT_READ_BYTES);
  const exitEntries = exitRead.lines.map(parseExitLogLine).slice(-EXPORT_EXIT_LIMIT);

  const recentErrors = [
    ...exitEntries.slice(-3).map(formatDaemonLogEntry),
    ...exportedWarnErrors.slice(-8).map((item) => formatDaemonLogEntry(item.entry)),
  ].slice(-8);

  const buildMetaParts = [
    ...(environment.commitHash != null ? [environment.commitHash] : []),
    environment.runtimeMode,
    ...(environment.build != null ? [`build ${environment.build}`] : []),
  ];
  const versionSummary = `${environment.version} (${buildMetaParts.join(", ")})`;

  const appHeaderNote = [
    appFileNames.length > 0 ? appFileNames.join(" -> ") : "none",
    `last ${exportedAppLogs.length} of ${signalAppEntries.length} events`,
    ...(omittedPollCount > 0 ? [`${omittedPollCount} 2xx poll requests omitted`] : []),
  ].join(", ");

  const sections: string[] = [
    "=== CiteMine Diagnostics Bundle (Redacted) ===",
    `Exported at:  ${now.toISOString()}`,
    `Version:      ${versionSummary}`,
    `Commit:       ${environment.commitHash ?? "(unknown)"}`,
    `Built at:     ${environment.builtAt ?? "(live dev)"}`,
    `Runtime mode: ${environment.runtimeMode}`,
    `Build ID:     ${environment.build ?? "(none)"}`,
    `License:      ${license}`,
    `Repository:   ${repositoryUrl}`,
    `Platform:     ${environment.platform} ${environment.arch} (OS ${environment.osRelease})`,
    `Node:         ${environment.nodeVersion}`,
    "Note:         API keys, tokens, passwords, and hostnames have been automatically redacted.",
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
    `=== Application Logs (${appHeaderNote}) ===`,
    exportedAppLogs.length > 0 ? exportedAppLogs.map((item) => formatDaemonLogEntry(item.entry)).join("\n") : "(empty)",
    "",
  ];

  return daemonDiagnosticsExportSchema.parse({
    fileName,
    content: sections.join("\n"),
    environment,
    recentErrors,
  });
}
