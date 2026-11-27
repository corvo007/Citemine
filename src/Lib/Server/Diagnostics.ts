import { readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import os from "node:os";
import { createRedactor, credentialRules, type Rules } from "@visulima/redact";
import { z } from "zod";
import { resolveDataDir } from "@/Lib/Paths";
import { daemonExitLogPath, daemonStderrPath, readTailInfo } from "@/Lib/Server/DaemonExit";
import { formatDaemonLogEntry } from "@/Lib/Server/LogFormat";
import {
  CITEMINE_VERSION,
  citemineBuildId,
  citemineBuildTime,
  citemineCommitHash,
  citemineRuntimeMode,
} from "@/Lib/Server/Version";
import {
  daemonDiagnosticsExportSchema,
  daemonEnvironmentSchema,
  daemonExitSchema,
  daemonLogsResponseSchema,
  type DaemonDiagnosticsExport,
  type DaemonEnvironment,
  type DaemonLogEntry,
  type DaemonLogLevel,
  type DaemonLogLevelFilter,
  type DaemonLogSource,
  type DaemonLogsResponse,
} from "@/Types/Daemon";

const ANSI_ESCAPE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;
const APP_LOG_READ_BYTES = 512 * 1024;
const STDERR_READ_BYTES = 64 * 1024;
const EXIT_READ_BYTES = 64 * 1024;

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

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildLocalHomePathRules(): Rules {
  const rules: Rules = [];
  try {
    const home = os.homedir().replace(/[\\/]+$/, "");
    if (home.length > 1) {
      const normalized = home.replace(/\\/g, "/");
      const segments = normalized.split("/");
      const parent = segments.slice(0, -1).join("/");
      const unixReplacement = parent.length > 0 ? `${parent}/<user>` : "/<user>";
      const winReplacement = parent.length > 0 ? `${parent.replace(/\//g, "\\")}\\<user>` : "\\<user>";
      const escapedUnix = escapeRegExp(normalized);
      const escapedWinSingle = escapeRegExp(normalized.replace(/\//g, "\\"));
      const escapedWinDouble = escapeRegExp(normalized.replace(/\//g, "\\\\"));

      rules.push({
        deep: true,
        key: "local_home_unix",
        pattern: new RegExp(escapedUnix, "gi"),
        replacement: unixReplacement,
      });
      if (escapedWinSingle !== escapedUnix) {
        rules.push({
          deep: true,
          key: "local_home_win",
          pattern: new RegExp(escapedWinSingle, "gi"),
          replacement: winReplacement,
        });
        rules.push({
          deep: true,
          key: "local_home_win_escaped",
          pattern: new RegExp(escapedWinDouble, "gi"),
          replacement: winReplacement.replace(/\\/g, "\\\\"),
        });
      }
    }
  } catch {
    // os.homedir() can fail in stripped container environments without HOME; fall back to generic path rules.
  }
  return rules;
}

const KNOWN_HOME_SUBDIRS =
  "(?:Library|Desktop|Documents|Downloads|AppData|Application Support|\\.citemine|\\.local|\\.config|\\.cache)";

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
  // Exact current-machine home directory (handles usernames with spaces or Unicode accurately).
  ...buildLocalHomePathRules(),
  // Generic macOS / Linux / Windows home paths (including usernames with spaces before known subdirs
  // and both single/double backslashes or forward slashes on Windows).
  {
    deep: true,
    key: "macos_home_spaced",
    pattern: new RegExp(`/Users/[^/\\r\\n"'` + "`" + `<>:;()\\[\\]{}]{1,64}(?=/${KNOWN_HOME_SUBDIRS}(?:/|$))`, "i"),
    replacement: "/Users/<user>",
  },
  {
    deep: true,
    key: "macos_home",
    pattern: /\/Users\/[^/\s"'`<>]+/,
    replacement: "/Users/<user>",
  },
  {
    deep: true,
    key: "linux_home",
    pattern: /\/home\/[^/\s"'`<>]+/,
    replacement: "/home/<user>",
  },
  {
    deep: true,
    key: "windows_home_spaced",
    pattern: new RegExp(
      `[A-Za-z]:(?:\\\\\\\\|\\\\|/)Users(?:\\\\\\\\|\\\\|/)[^\\\\/\\r\\n"'` +
        "`" +
        `<>:;()\\[\\]{}]{1,64}(?=(?:\\\\\\\\|\\\\|/)${KNOWN_HOME_SUBDIRS}(?:\\\\\\\\|\\\\|/|$))`,
      "i",
    ),
    replacement: "C:\\Users\\<user>",
  },
  {
    deep: true,
    key: "windows_home",
    pattern: /[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\\\s/"'`<>]+/i,
    replacement: "C:\\Users\\<user>",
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
 * Redact secrets and personal path identifiers from arbitrary plain text before logs leave
 * local disk (viewer, exported diagnostic file, or prefilled GitHub issue).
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

const errorObjectSchema = z.object({ message: z.string() });

function summarizeExtraError(parsed: z.infer<typeof pinoLineSchema>): string | null {
  if (typeof parsed.error === "string" && parsed.error.trim().length > 0) return parsed.error.trim();
  if (typeof parsed.err === "string" && parsed.err.trim().length > 0) return parsed.err.trim();
  const errObj = errorObjectSchema.safeParse(parsed.err);
  if (errObj.success && errObj.data.message.trim().length > 0) return errObj.data.message.trim();
  return null;
}

function parseAppLogLine(line: string): DaemonLogEntry {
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
        const errDetail = summarizeExtraError(data);
        const errSuffix = errDetail != null && !baseMsg.includes(errDetail) ? ` — ${errDetail}` : "";
        return {
          time,
          level,
          module: moduleName,
          message: redactLogText(`${baseMsg}${reqSuffix}${errSuffix}`),
          raw: cleanJson,
        };
      }
    }
  } catch {
    // Non-JSON line (e.g., partial head after tail read or raw output): fall through to raw display.
  }
  const clean = redactLogText(stripped);
  return {
    time: null,
    level: "raw",
    module: null,
    message: clean,
    raw: clean,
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

function findLatestAppLogPath(): string | null {
  const logDir = join(resolveDataDir(), "logs");
  let names: string[];
  try {
    names = readdirSync(logDir);
  } catch (err) {
    if (isEnoent(err)) return null;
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
  return candidates[0]?.fullPath ?? null;
}

function resolveLogSourceFile(source: DaemonLogSource): { path: string | null; maxBytes: number } {
  if (source === "app") return { path: findLatestAppLogPath(), maxBytes: APP_LOG_READ_BYTES };
  if (source === "stderr") return { path: daemonStderrPath(), maxBytes: STDERR_READ_BYTES };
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

export async function getDaemonEnvironment(): Promise<DaemonEnvironment> {
  return daemonEnvironmentSchema.parse({
    version: CITEMINE_VERSION,
    build: await citemineBuildId(),
    commitHash: citemineCommitHash(),
    builtAt: citemineBuildTime(),
    runtimeMode: citemineRuntimeMode(),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    nodeVersion: process.version,
  });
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

  const parsed = lines.map((line) =>
    opts.source === "app"
      ? parseAppLogLine(line)
      : opts.source === "exit"
        ? parseExitLogLine(line)
        : parseStderrLine(line),
  );
  const filtered =
    opts.source === "app" ? parsed.filter((entry) => levelMatchesFilter(entry.level, opts.level)) : parsed;
  const entries = filtered.slice(-opts.limit);

  return daemonLogsResponseSchema.parse({
    environment,
    source: opts.source,
    fileName: basename(filePath),
    entries,
    totalLines: filtered.length,
    truncated: byteTruncated || filtered.length > opts.limit,
  });
}

export async function buildDiagnosticsBundle(): Promise<DaemonDiagnosticsExport> {
  const environment = await getDaemonEnvironment();
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const fileName = `citemine-diagnostics-${stamp}.txt`;

  const [appLogs, stderrLogs, exitLogs] = await Promise.all([
    readDaemonLogs({ source: "app", level: "all", limit: 400 }),
    readDaemonLogs({ source: "stderr", level: "all", limit: 200 }),
    readDaemonLogs({ source: "exit", level: "all", limit: 10 }),
  ]);

  const recentErrors = [
    ...exitLogs.entries.slice(-3).map(formatDaemonLogEntry),
    ...appLogs.entries
      .filter((entry) => entry.level === "error" || entry.level === "fatal" || entry.level === "warn")
      .slice(-8)
      .map(formatDaemonLogEntry),
  ].slice(-8);

  const buildMetaParts = [
    ...(environment.commitHash != null ? [environment.commitHash] : []),
    environment.runtimeMode,
    ...(environment.build != null ? [`build ${environment.build}`] : []),
  ];
  const versionSummary = `${environment.version} (${buildMetaParts.join(", ")})`;

  const sections: string[] = [
    "=== CiteMine Diagnostics Bundle (Redacted) ===",
    `Exported at: ${now.toISOString()}`,
    `Version:     ${versionSummary}`,
    `Platform:    ${environment.platform} ${environment.arch} (OS ${environment.osRelease})`,
    `Node:        ${environment.nodeVersion}`,
    "Note:        API keys, tokens, hostnames, and local home usernames have been automatically redacted.",
    "",
    `=== Unclean Daemon Exits (${exitLogs.fileName ?? "none"}) ===`,
    exitLogs.entries.length > 0
      ? exitLogs.entries.map(formatDaemonLogEntry).join("\n")
      : "(no unexpected exits recorded)",
    "",
    `=== Daemon Stderr (${stderrLogs.fileName ?? "none"}) ===`,
    stderrLogs.entries.length > 0 ? stderrLogs.entries.map((entry) => entry.message).join("\n") : "(empty)",
    "",
    `=== Application Logs (${appLogs.fileName ?? "none"}, last ${appLogs.entries.length} lines) ===`,
    appLogs.entries.length > 0 ? appLogs.entries.map(formatDaemonLogEntry).join("\n") : "(empty)",
    "",
  ];

  return daemonDiagnosticsExportSchema.parse({
    fileName,
    content: sections.join("\n"),
    environment,
    recentErrors,
  });
}
