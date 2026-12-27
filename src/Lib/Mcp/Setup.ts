/**
 * One-click MCP configuration for 10 local AI assistants:
 * Claude Code, Claude Desktop (incl. Windows MSIX/Store), Codex, OpenCode (v1 & v2),
 * Cursor, Gemini CLI, Antigravity, Zed, VS Code, and Windsurf.
 *
 * Cross-platform paths, env overrides, field preservation, and lock semantics are adapted from
 * yetone/magpie (MIT), farion1231/cc-switch, neondatabase/add-mcp, and jlowin/fastmcp.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";
import {
  parseJsoncObject,
  patchJsoncPaths,
  readTextSnapshot,
  withClaudeConfigLock,
  writeConfigAtomic,
} from "@/Lib/Mcp/ConfigFile";
import {
  mcpClientIdSchema,
  mcpClientInfoSchema,
  mcpInvocationSchema,
  type McpClientActionOutcome,
  type McpClientId,
  type McpClientInfo,
  type McpClientState,
  type McpInvocation,
} from "@/Types/McpSetup";

const SERVER_NAME = "citemine";

export interface McpSetupEnv {
  homeDir: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  invocation: McpInvocation;
  /** Optional backup root override for isolated tests. */
  backupRoot?: string;
}

type ClientFormat =
  | "claude-code"
  | "claude-desktop"
  | "codex"
  | "opencode"
  | "cursor"
  | "gemini-cli"
  | "antigravity"
  | "zed"
  | "vscode"
  | "windsurf";

interface ClientSpec {
  id: McpClientId;
  name: string;
  format: ClientFormat;
  configPath: (env: McpSetupEnv) => string;
  detectInstalled: (env: McpSetupEnv, configPath: string) => boolean;
}

const jsonRecordSchema = z.record(z.string(), z.unknown());

const stdioEntrySchema = z
  .object({
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
  })
  .passthrough();

const opencodeEntrySchema = z
  .object({
    command: z.array(z.string().min(1)).min(1),
  })
  .passthrough();

/**
 * True when the current binary lives on a transient mount that disappears on exit:
 * - macOS: Gatekeeper App Translocation or a mounted DMG volume (`/Volumes/...`)
 * - Linux: AppImage FUSE mount (`/tmp/.mount_*`, any `/.mount_*` segment, or inside `APPDIR` / `APPIMAGE` tmp mount)
 */
export function isEphemeralExecutablePath(
  execPath = process.execPath,
  platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (platform === "darwin") {
    return execPath.includes("/AppTranslocation/") || execPath.startsWith("/Volumes/");
  }
  if (platform === "linux") {
    if (execPath.includes("/.mount_")) return true;
    const appDir = env["APPDIR"]?.trim();
    if (appDir != null && appDir.length > 0 && (execPath === appDir || execPath.startsWith(`${appDir}/`))) {
      return true;
    }
    const appImage = env["APPIMAGE"]?.trim();
    if (appImage != null && appImage.length > 0 && execPath.startsWith("/tmp/")) {
      return true;
    }
  }
  return false;
}

/** Resolves the command, args, and optional env that launch this CiteMine binary as a stdio MCP server. */
export function resolveMcpInvocation(): McpInvocation {
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
    return mcpInvocationSchema.parse({ command: process.execPath, args: ["mcp"] });
  }
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    return mcpInvocationSchema.parse({
      command: process.execPath,
      args: [join(import.meta.dirname, "citemine.js"), "mcp"],
    });
  }
  const repoRoot = resolve(import.meta.dirname, "..", "..", "..");
  return mcpInvocationSchema.parse({
    command: process.execPath,
    args: ["--import", import.meta.resolve("tsx/esm"), join(repoRoot, "src", "Entry.ts"), "mcp"],
    env: { TSX_TSCONFIG_PATH: join(repoRoot, "tsconfig.json") },
  });
}

/** Standard `mcpServers` JSON snippet for manual copy into any AI client not in the built-in list. */
export function formatStandardMcpJson(inv: McpInvocation = resolveMcpInvocation()): string {
  const entry: Record<string, unknown> = { command: inv.command, args: inv.args };
  if (inv.env != null && Object.keys(inv.env).length > 0) entry["env"] = inv.env;
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: entry } }, null, 2);
}

function defaultEnv(override?: Partial<McpSetupEnv>): McpSetupEnv {
  return {
    homeDir: override?.homeDir ?? homedir(),
    platform: override?.platform ?? process.platform,
    env: override?.env ?? process.env,
    invocation: override?.invocation ?? resolveMcpInvocation(),
    ...(override?.backupRoot != null ? { backupRoot: override.backupRoot } : {}),
  };
}

function envAbsDir(env: McpSetupEnv, key: string): string | null {
  const raw = env.env[key]?.trim();
  return raw != null && raw.length > 0 && isAbsolute(raw) ? resolve(raw) : null;
}

function xdgConfigHome(env: McpSetupEnv): string {
  return envAbsDir(env, "XDG_CONFIG_HOME") ?? join(env.homeDir, ".config");
}

function commandOnPath(binName: string, env: McpSetupEnv): boolean {
  const pathValue = env.env["PATH"] ?? env.env["Path"] ?? "";
  if (pathValue.length === 0) return false;
  const exts = env.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of pathValue.split(delimiter)) {
    if (dir.length === 0) continue;
    for (const ext of exts) {
      if (existsSync(join(dir, `${binName}${ext}`))) return true;
    }
  }
  return false;
}

function claudeCodeConfigPath(env: McpSetupEnv): string {
  const customDir = envAbsDir(env, "CLAUDE_CONFIG_DIR");
  if (customDir != null) {
    const legacy = join(customDir, ".config.json");
    if (existsSync(legacy) && statSync(legacy).size > 0) return legacy;
    return join(customDir, ".claude.json");
  }
  return join(env.homeDir, ".claude.json");
}

function dirMtimeMs(dir: string): number {
  try {
    return statSync(dir).mtimeMs;
  } catch {
    return 0;
  }
}

/** Finds Windows MSIX/Store Claude Desktop `LocalCache\Roaming\Claude` (modeled on yetone/magpie desktopdir.go). */
function findWindowsClaudeMsixDir(env: McpSetupEnv): string | null {
  const localAppData = envAbsDir(env, "LOCALAPPDATA") ?? join(env.homeDir, "AppData", "Local");
  const packagesDir = join(localAppData, "Packages");
  if (!existsSync(packagesDir)) return null;
  try {
    const candidates = readdirSync(packagesDir)
      .filter((name) => name.startsWith("Claude_") || name.startsWith("AnthropicPBC.Claude_"))
      .map((name) => join(packagesDir, name, "LocalCache", "Roaming", "Claude"))
      .filter((dir) => existsSync(dir));
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => dirMtimeMs(b) - dirMtimeMs(a));
    return candidates[0] ?? null;
  } catch {
    return null;
  }
}

function claudeDesktopConfigPath(env: McpSetupEnv): string {
  if (env.platform === "darwin") {
    return join(env.homeDir, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  if (env.platform === "win32") {
    const roaming = envAbsDir(env, "APPDATA") ?? join(env.homeDir, "AppData", "Roaming");
    const classicDir = join(roaming, "Claude");
    const msixDir = findWindowsClaudeMsixDir(env);
    if (msixDir != null) {
      const classicMtime = dirMtimeMs(classicDir);
      const msixMtime = dirMtimeMs(msixDir);
      if (classicMtime === 0 || msixMtime >= classicMtime) {
        return join(msixDir, "claude_desktop_config.json");
      }
    }
    return join(classicDir, "claude_desktop_config.json");
  }
  return join(xdgConfigHome(env), "Claude", "claude_desktop_config.json");
}

function codexConfigPath(env: McpSetupEnv): string {
  const codexHome = envAbsDir(env, "CODEX_HOME");
  return join(codexHome ?? join(env.homeDir, ".codex"), "config.toml");
}

function opencodeConfigPath(env: McpSetupEnv): string {
  const explicitFile = envAbsDir(env, "OPENCODE_CONFIG");
  if (explicitFile != null) return explicitFile;
  const dir = envAbsDir(env, "OPENCODE_CONFIG_DIR") ?? join(xdgConfigHome(env), "opencode");
  const jsonPath = join(dir, "opencode.json");
  const jsoncPath = join(dir, "opencode.jsonc");
  if (!existsSync(jsonPath) && existsSync(jsoncPath)) return jsoncPath;
  return jsonPath;
}

function geminiCliConfigPath(env: McpSetupEnv): string {
  const customHome = envAbsDir(env, "GEMINI_CLI_HOME");
  return join(customHome ?? env.homeDir, ".gemini", "settings.json");
}

function zedConfigPath(env: McpSetupEnv): string {
  if (env.platform === "win32") {
    const roaming = envAbsDir(env, "APPDATA") ?? join(env.homeDir, "AppData", "Roaming");
    return join(roaming, "Zed", "settings.json");
  }
  if (env.platform === "linux") {
    const flatpak = envAbsDir(env, "FLATPAK_XDG_CONFIG_HOME");
    return join(flatpak ?? xdgConfigHome(env), "zed", "settings.json");
  }
  // Verified against zed-industries/zed crates/paths/src/paths.rs: macOS uses ~/.config/zed.
  return join(env.homeDir, ".config", "zed", "settings.json");
}

function vscodeConfigPath(env: McpSetupEnv): string {
  if (env.platform === "darwin") {
    return join(env.homeDir, "Library", "Application Support", "Code", "User", "mcp.json");
  }
  if (env.platform === "win32") {
    const roaming = envAbsDir(env, "APPDATA") ?? join(env.homeDir, "AppData", "Roaming");
    return join(roaming, "Code", "User", "mcp.json");
  }
  return join(xdgConfigHome(env), "Code", "User", "mcp.json");
}

const CLIENT_SPECS: readonly ClientSpec[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    format: "claude-code",
    configPath: claudeCodeConfigPath,
    detectInstalled: (env, cfg) =>
      existsSync(cfg) || existsSync(join(env.homeDir, ".claude")) || commandOnPath("claude", env),
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    format: "claude-desktop",
    configPath: claudeDesktopConfigPath,
    detectInstalled: (env, cfg) => {
      if (existsSync(cfg) || existsSync(dirname(cfg))) return true;
      if (env.platform === "darwin") return existsSync("/Applications/Claude.app");
      if (env.platform === "win32") {
        const local = envAbsDir(env, "LOCALAPPDATA") ?? join(env.homeDir, "AppData", "Local");
        return existsSync(join(local, "AnthropicClaude", "claude.exe")) || findWindowsClaudeMsixDir(env) != null;
      }
      return false;
    },
  },
  {
    id: "codex",
    name: "Codex",
    format: "codex",
    configPath: codexConfigPath,
    detectInstalled: (env, cfg) => existsSync(cfg) || existsSync(dirname(cfg)) || commandOnPath("codex", env),
  },
  {
    id: "opencode",
    name: "OpenCode",
    format: "opencode",
    configPath: opencodeConfigPath,
    detectInstalled: (env, cfg) => existsSync(cfg) || existsSync(dirname(cfg)) || commandOnPath("opencode", env),
  },
  {
    id: "cursor",
    name: "Cursor",
    format: "cursor",
    configPath: (env) => join(env.homeDir, ".cursor", "mcp.json"),
    detectInstalled: (env, cfg) =>
      existsSync(cfg) ||
      existsSync(dirname(cfg)) ||
      (env.platform === "darwin" && existsSync("/Applications/Cursor.app")),
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    format: "gemini-cli",
    configPath: geminiCliConfigPath,
    detectInstalled: (env, cfg) => existsSync(cfg) || commandOnPath("gemini", env),
  },
  {
    id: "antigravity",
    name: "Antigravity",
    format: "antigravity",
    configPath: (env) => join(env.homeDir, ".gemini", "config", "mcp_config.json"),
    detectInstalled: (env, cfg) =>
      existsSync(cfg) ||
      existsSync(join(env.homeDir, ".gemini", "antigravity")) ||
      existsSync(join(env.homeDir, ".gemini", "antigravity-cli")) ||
      commandOnPath("agy", env),
  },
  {
    id: "zed",
    name: "Zed",
    format: "zed",
    configPath: zedConfigPath,
    detectInstalled: (env, cfg) =>
      existsSync(cfg) ||
      existsSync(dirname(cfg)) ||
      (env.platform === "darwin" && existsSync("/Applications/Zed.app")) ||
      commandOnPath("zed", env),
  },
  {
    id: "vscode",
    name: "VS Code",
    format: "vscode",
    configPath: vscodeConfigPath,
    detectInstalled: (env, cfg) =>
      existsSync(cfg) ||
      existsSync(dirname(cfg)) ||
      (env.platform === "darwin" && existsSync("/Applications/Visual Studio Code.app")) ||
      commandOnPath("code", env),
  },
  {
    id: "windsurf",
    name: "Windsurf",
    format: "windsurf",
    configPath: (env) => join(env.homeDir, ".codeium", "windsurf", "mcp_config.json"),
    detectInstalled: (env, cfg) =>
      existsSync(cfg) ||
      existsSync(dirname(cfg)) ||
      (env.platform === "darwin" && existsSync("/Applications/Windsurf.app")),
  },
];

function specById(id: McpClientId): ClientSpec {
  const found = CLIENT_SPECS.find((item) => item.id === id);
  if (found == null) throw new Error(`Unknown MCP client: ${id}`);
  return found;
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function formatInvocation(inv: McpInvocation): string {
  return [inv.command, ...inv.args].join(" ");
}

/** Recognizes entries originally written by CiteMine (narrow check — never matches unrelated `Entry.ts` projects). */
function looksLikeCiteMineInvocation(inv: McpInvocation): boolean {
  const cmdBase = basename(inv.command).toLowerCase();
  const hasMcpArg = inv.args.includes("mcp") || inv.args.includes("--mcp");
  if (!hasMcpArg) return false;
  if (cmdBase === "citemine" || cmdBase === "citemine.exe") return true;
  return inv.args.some((arg) => {
    const lower = arg.toLowerCase();
    return lower.includes("citemine") || lower.includes("paper-qa-ui");
  });
}

function classifyExisting(
  existing: McpInvocation | null,
  target: McpInvocation,
  hasUnknownShape: boolean,
): { state: McpClientState; existingCommand: string | null } {
  if (hasUnknownShape) return { state: "conflict", existingCommand: null };
  if (existing == null) return { state: "not_configured", existingCommand: null };
  const label = formatInvocation(existing);
  if (existing.command === target.command && arraysEqual(existing.args, target.args)) {
    return { state: "configured", existingCommand: label };
  }
  if (looksLikeCiteMineInvocation(existing)) {
    return { state: "outdated", existingCommand: label };
  }
  return { state: "conflict", existingCommand: label };
}

function openCodeV2Servers(mcpObj: Record<string, unknown>): Record<string, unknown> | null {
  const raw = mcpObj["servers"];
  const parsed = jsonRecordSchema.safeParse(raw);
  if (!parsed.success) return null;
  for (const ownKey of ["type", "command", "url"]) {
    if (ownKey in parsed.data) return null;
  }
  return parsed.data;
}

function jsonContainerKey(format: ClientFormat): string {
  if (format === "opencode") return "mcp";
  if (format === "zed") return "context_servers";
  if (format === "vscode") return "servers";
  return "mcpServers";
}

function extractEntryFromJson(
  format: ClientFormat,
  root: Record<string, unknown>,
): { existing: McpInvocation | null; rawEntry: Record<string, unknown> | null; hasUnknownShape: boolean } {
  const containerRaw = root[jsonContainerKey(format)];
  if (containerRaw == null) return { existing: null, rawEntry: null, hasUnknownShape: false };
  const containerParsed = jsonRecordSchema.safeParse(containerRaw);
  if (!containerParsed.success) return { existing: null, rawEntry: null, hasUnknownShape: true };

  if (format === "opencode") {
    const v2 = openCodeV2Servers(containerParsed.data);
    const entry = v2?.[SERVER_NAME] ?? containerParsed.data[SERVER_NAME];
    if (entry == null) return { existing: null, rawEntry: null, hasUnknownShape: false };
    const parsed = opencodeEntrySchema.safeParse(entry);
    if (!parsed.success) return { existing: null, rawEntry: null, hasUnknownShape: true };
    const [command, ...args] = parsed.data.command;
    if (command == null) return { existing: null, rawEntry: null, hasUnknownShape: true };
    return { existing: { command, args }, rawEntry: parsed.data, hasUnknownShape: false };
  }

  const entry = containerParsed.data[SERVER_NAME];
  if (entry == null) return { existing: null, rawEntry: null, hasUnknownShape: false };
  const parsed = stdioEntrySchema.safeParse(entry);
  if (!parsed.success) return { existing: null, rawEntry: null, hasUnknownShape: true };
  return {
    existing: { command: parsed.data.command, args: parsed.data.args ?? [] },
    rawEntry: parsed.data,
    hasUnknownShape: false,
  };
}

function extractEntryFromToml(path: string): { existing: McpInvocation | null; hasUnknownShape: boolean } {
  const snapshot = readTextSnapshot(path);
  if (!snapshot.exists || snapshot.text.trim().length === 0) {
    return { existing: null, hasUnknownShape: false };
  }
  const doc = jsonRecordSchema.parse(parseToml(snapshot.text));
  const serversRaw = doc["mcp_servers"];
  if (serversRaw == null) return { existing: null, hasUnknownShape: false };
  const serversParsed = jsonRecordSchema.safeParse(serversRaw);
  if (!serversParsed.success) return { existing: null, hasUnknownShape: true };
  const entry = serversParsed.data[SERVER_NAME];
  if (entry == null) return { existing: null, hasUnknownShape: false };
  const parsed = stdioEntrySchema.safeParse(entry);
  if (!parsed.success) return { existing: null, hasUnknownShape: true };
  return { existing: { command: parsed.data.command, args: parsed.data.args ?? [] }, hasUnknownShape: false };
}

function inspectClient(spec: ClientSpec, env: McpSetupEnv): McpClientInfo {
  const configPath = spec.configPath(env);
  const installed = spec.detectInstalled(env, configPath);
  try {
    const extracted =
      spec.format === "codex"
        ? extractEntryFromToml(configPath)
        : extractEntryFromJson(spec.format, parseJsoncObject(readTextSnapshot(configPath).text));
    const classified = classifyExisting(extracted.existing, env.invocation, extracted.hasUnknownShape);
    return mcpClientInfoSchema.parse({
      id: spec.id,
      name: spec.name,
      configPath,
      installed,
      state: classified.state,
      existingCommand: classified.existingCommand,
      error: null,
    });
  } catch (err) {
    return mcpClientInfoSchema.parse({
      id: spec.id,
      name: spec.name,
      configPath,
      installed,
      state: "invalid_config",
      existingCommand: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Lists all 10 supported local AI assistants with their installation and CiteMine MCP status. */
export function inspectMcpClients(overrideEnv?: Partial<McpSetupEnv>): McpClientInfo[] {
  const env = defaultEnv(overrideEnv);
  return CLIENT_SPECS.map((spec) => inspectClient(spec, env));
}

/**
 * Merges transport fields onto any existing CiteMine entry so user-added fields (`env`, timeouts,
 * `disabledTools`, `autoApprove`) survive path updates.
 */
function buildJsonEntry(
  format: ClientFormat,
  inv: McpInvocation,
  openCodeV2: boolean,
  previousEntry: Record<string, unknown> | null,
): Record<string, unknown> {
  const preserved = previousEntry != null ? { ...previousEntry } : {};
  if (format === "opencode") {
    const next: Record<string, unknown> = {
      ...preserved,
      type: "local",
      command: [inv.command, ...inv.args],
    };
    if (openCodeV2) {
      delete next["enabled"];
    } else if (!("enabled" in next)) {
      next["enabled"] = true;
    }
    if (inv.env != null && Object.keys(inv.env).length > 0) {
      const existingEnv = jsonRecordSchema.safeParse(preserved["environment"]);
      next["environment"] = { ...(existingEnv.success ? existingEnv.data : {}), ...inv.env };
    }
    return next;
  }

  const next: Record<string, unknown> = {
    ...preserved,
    ...(format === "claude-code" || format === "vscode" ? { type: "stdio" } : {}),
    command: inv.command,
    args: inv.args,
  };
  if (inv.env != null && Object.keys(inv.env).length > 0) {
    const existingEnv = jsonRecordSchema.safeParse(preserved["env"]);
    next["env"] = { ...(existingEnv.success ? existingEnv.data : {}), ...inv.env };
  } else if (format === "claude-code" && !("env" in next)) {
    next["env"] = {};
  }
  return next;
}

function formatCodexSection(inv: McpInvocation): string {
  const argsList = inv.args.map((arg) => JSON.stringify(arg)).join(", ");
  let block = `[mcp_servers.${SERVER_NAME}]\ncommand = ${JSON.stringify(inv.command)}\nargs = [${argsList}]\n`;
  if (inv.env != null && Object.keys(inv.env).length > 0) {
    const pairs = Object.entries(inv.env)
      .map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`)
      .join(", ");
    block += `env = { ${pairs} }\n`;
  }
  return block;
}

/** Tracks TOML multi-line string delimiter (`"""` or `'''`) so `[` inside multi-line strings never looks like a table header. */
function advanceTomlMultilineState(line: string, quote: '"""' | "'''" | null): '"""' | "'''" | null {
  let state = quote;
  let i = 0;
  while (i < line.length) {
    if (state == null && line[i] === "#") break;
    if (state == null) {
      if (line.startsWith('"""', i)) {
        state = '"""';
        i += 3;
        continue;
      }
      if (line.startsWith("'''", i)) {
        state = "'''";
        i += 3;
        continue;
      }
    } else if (line.startsWith(state, i) && (state === "'''" || line[i - 1] !== "\\")) {
      state = null;
      i += 3;
      continue;
    }
    i++;
  }
  return state;
}

/**
 * Updates or removes `[mcp_servers.citemine]` in a Codex TOML file while preserving comments,
 * formatting, and (on update) user-added fields/sub-tables such as `tool_timeout_sec` or `[mcp_servers.citemine.env]`.
 */
function upsertCodexToml(raw: string, inv: McpInvocation | null, preserveFieldsOnUpdate: boolean): string {
  if (raw.trim().length > 0) parseToml(raw);

  const lines = raw.length === 0 ? [] : raw.split(/\r?\n/);
  const sectionHeaderRe = /^\s*\[\s*mcp_servers\.(?:citemine|"citemine"|'citemine')\s*\](?:\s*#.*)?$/;
  const subTableRe = /^\s*\[{1,2}\s*mcp_servers\.(?:citemine|"citemine"|'citemine')\./;
  const anyTableRe = /^\s*\[/;
  const cmdKeyRe = /^\s*command\s*=/;
  const argsKeyRe = /^\s*args\s*=/;

  // When updating an existing `[mcp_servers.citemine]` table, patch only `command` and `args` in place.
  if (inv != null && preserveFieldsOnUpdate) {
    let multiline: '"""' | "'''" | null = null;
    let inTarget = false;
    let foundSection = false;
    let wroteCmd = false;
    let wroteArgs = false;
    const out: string[] = [];
    const cmdLine = `command = ${JSON.stringify(inv.command)}`;
    const argsLine = `args = [${inv.args.map((a) => JSON.stringify(a)).join(", ")}]`;

    for (const line of lines) {
      const isHeader = multiline == null && anyTableRe.test(line);
      if (isHeader) {
        if (inTarget) {
          if (!wroteCmd) out.push(cmdLine);
          if (!wroteArgs) out.push(argsLine);
          inTarget = false;
        }
        if (sectionHeaderRe.test(line)) {
          inTarget = true;
          foundSection = true;
        }
      }
      if (inTarget && multiline == null && cmdKeyRe.test(line)) {
        out.push(cmdLine);
        wroteCmd = true;
      } else if (inTarget && multiline == null && argsKeyRe.test(line)) {
        out.push(argsLine);
        wroteArgs = true;
      } else {
        out.push(line);
      }
      multiline = advanceTomlMultilineState(line, multiline);
    }
    if (inTarget) {
      if (!wroteCmd) out.push(cmdLine);
      if (!wroteArgs) out.push(argsLine);
    }
    if (foundSection) {
      const result = `${out.join("\n").replace(/\n+$/, "")}\n`;
      parseToml(result);
      return result;
    }
  }

  // Full section removal (for uninstall, fresh install, or force overwrite) including child/array tables.
  const kept: string[] = [];
  let multiline: '"""' | "'''" | null = null;
  let skipping = false;
  for (const line of lines) {
    if (multiline == null && (sectionHeaderRe.test(line) || subTableRe.test(line))) {
      skipping = true;
      multiline = advanceTomlMultilineState(line, multiline);
      continue;
    }
    if (multiline == null && skipping && anyTableRe.test(line)) {
      skipping = false;
    }
    if (!skipping) kept.push(line);
    multiline = advanceTomlMultilineState(line, multiline);
  }

  let base = kept.join("\n").replace(/\n+$/, "");
  if (inv != null) {
    const block = formatCodexSection(inv);
    base = base.length > 0 ? `${base}\n\n${block}` : block;
  } else if (base.length > 0) {
    base = `${base}\n`;
  }

  if (base.trim().length > 0) parseToml(base);
  return base;
}

async function runWithOptionalLock<T>(spec: ClientSpec, configPath: string, fn: () => T | Promise<T>): Promise<T> {
  return spec.format === "claude-code" ? withClaudeConfigLock(configPath, fn) : fn();
}

export async function installMcpClient(
  id: McpClientId,
  opts: { force?: boolean; env?: Partial<McpSetupEnv> } = {},
): Promise<McpClientActionOutcome> {
  const env = defaultEnv(opts.env);
  const spec = specById(id);
  const configPath = spec.configPath(env);

  try {
    return await runWithOptionalLock(spec, configPath, () => {
      const current = inspectClient(spec, env);
      if (current.state === "invalid_config") {
        return {
          id,
          ok: false,
          status: "error",
          backupPath: null,
          error: current.error ?? "Existing configuration file could not be parsed",
        };
      }
      if (current.state === "configured") {
        return { id, ok: true, status: "unchanged", backupPath: null, error: null };
      }
      if (current.state === "conflict" && opts.force !== true) {
        return {
          id,
          ok: false,
          status: "conflict",
          backupPath: null,
          error: `Existing "${SERVER_NAME}" entry differs from CiteMine; confirm overwrite to replace it.`,
        };
      }

      const snapshot = readTextSnapshot(configPath);
      const preserveUserFields = current.state === "outdated";
      let nextText: string;
      if (spec.format === "codex") {
        nextText = upsertCodexToml(snapshot.text, env.invocation, preserveUserFields);
      } else {
        const root = parseJsoncObject(snapshot.text);
        const containerKey = jsonContainerKey(spec.format);
        let targetPath: (string | number)[] = [containerKey, SERVER_NAME];
        let useOpenCodeV2 = false;
        if (spec.format === "opencode") {
          const mcpObj = jsonRecordSchema.safeParse(root["mcp"]);
          if (mcpObj.success && openCodeV2Servers(mcpObj.data) != null) {
            targetPath = ["mcp", "servers", SERVER_NAME];
            useOpenCodeV2 = true;
          }
        }
        const prevRaw = preserveUserFields ? extractEntryFromJson(spec.format, root).rawEntry : null;
        const entry = buildJsonEntry(spec.format, env.invocation, useOpenCodeV2, prevRaw);
        nextText = patchJsoncPaths(snapshot.text, [{ path: targetPath, value: entry }]);
      }

      const writeRes = writeConfigAtomic(configPath, nextText, snapshot, {
        clientId: spec.id,
        ...(spec.format === "claude-code" ? { defaultNewMode: 0o600 } : {}),
        ...(env.backupRoot != null ? { backupRoot: env.backupRoot } : {}),
      });
      return {
        id,
        ok: true,
        status: !writeRes.wrote ? "unchanged" : current.state === "outdated" ? "updated" : "installed",
        backupPath: writeRes.backupPath,
        error: null,
      };
    });
  } catch (err) {
    return {
      id,
      ok: false,
      status: "error",
      backupPath: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function uninstallMcpClient(
  id: McpClientId,
  opts: { force?: boolean; env?: Partial<McpSetupEnv> } = {},
): Promise<McpClientActionOutcome> {
  const env = defaultEnv(opts.env);
  const spec = specById(id);
  const configPath = spec.configPath(env);

  try {
    return await runWithOptionalLock(spec, configPath, () => {
      const current = inspectClient(spec, env);
      if (current.state === "not_configured") {
        return { id, ok: true, status: "unchanged", backupPath: null, error: null };
      }
      if (current.state === "invalid_config") {
        return {
          id,
          ok: false,
          status: "error",
          backupPath: null,
          error: current.error ?? "Existing configuration file could not be parsed",
        };
      }
      if (current.state === "conflict" && opts.force !== true) {
        return {
          id,
          ok: false,
          status: "conflict",
          backupPath: null,
          error: `Existing "${SERVER_NAME}" entry does not belong to CiteMine; pass force to remove it.`,
        };
      }

      const snapshot = readTextSnapshot(configPath);
      let nextText: string;
      if (spec.format === "codex") {
        nextText = upsertCodexToml(snapshot.text, null, false);
      } else if (spec.format === "opencode") {
        const root = parseJsoncObject(snapshot.text);
        const mcpObj = jsonRecordSchema.safeParse(root["mcp"]);
        const ops: Array<{ path: (string | number)[]; value: unknown }> = [];
        if (mcpObj.success) {
          if (SERVER_NAME in mcpObj.data) ops.push({ path: ["mcp", SERVER_NAME], value: undefined });
          const v2 = openCodeV2Servers(mcpObj.data);
          if (v2 != null && SERVER_NAME in v2) ops.push({ path: ["mcp", "servers", SERVER_NAME], value: undefined });
        }
        nextText = ops.length > 0 ? patchJsoncPaths(snapshot.text, ops) : snapshot.text;
      } else {
        nextText = patchJsoncPaths(snapshot.text, [
          { path: [jsonContainerKey(spec.format), SERVER_NAME], value: undefined },
        ]);
      }

      const writeRes = writeConfigAtomic(configPath, nextText, snapshot, {
        clientId: spec.id,
        ...(env.backupRoot != null ? { backupRoot: env.backupRoot } : {}),
      });
      return {
        id,
        ok: true,
        status: writeRes.wrote ? "uninstalled" : "unchanged",
        backupPath: writeRes.backupPath,
        error: null,
      };
    });
  } catch (err) {
    return {
      id,
      ok: false,
      status: "error",
      backupPath: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Silently updates previously configured CiteMine MCP entries whose binary path moved (e.g. after
 * relocating CiteMine.app or reinstalling on Windows). Skips ephemeral macOS DMG/AppTranslocation
 * paths, never touches `conflict` or unconfigured apps, and preserves user-added fields.
 */
export async function syncOutdatedMcpClients(overrideEnv?: Partial<McpSetupEnv>): Promise<McpClientActionOutcome[]> {
  const env = defaultEnv(overrideEnv);
  if (isEphemeralExecutablePath(env.invocation.command, env.platform, env.env)) return [];
  const outdated = inspectMcpClients(env).filter((client) => client.state === "outdated");
  const results: McpClientActionOutcome[] = [];
  for (const client of outdated) {
    results.push(await installMcpClient(client.id, { env }));
  }
  return results;
}

export const ALL_MCP_CLIENT_IDS: readonly McpClientId[] = mcpClientIdSchema.options;
