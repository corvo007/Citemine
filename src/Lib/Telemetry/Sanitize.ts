import { homedir } from "node:os";
import { detectCloudSyncProvider } from "@/Lib/Paths";

/**
 * Pure telemetry sanitization helpers (Lib/ layer only):
 * - Sentry path redaction (Decision 1 Option C): replaces home-directory username with `~` while
 *   keeping the remaining path verbatim so Chinese/non-ASCII/long-path bugs remain diagnosable.
 * - Mixpanel coarse path features, host kind classification, and gentle subfield normalization.
 */

const SUBFIELD_MAX_CHARS = 40;

const KNOWN_HOST_KINDS: ReadonlyArray<readonly [string, string]> = [
  ["siliconflow", "siliconflow"],
  ["openai.com", "openai"],
  ["anthropic.com", "anthropic"],
  ["generativelanguage.googleapis.com", "gemini"],
  ["googleapis.com", "gemini"],
  ["deepseek.com", "deepseek"],
  ["openrouter.ai", "openrouter"],
  ["dashscope", "dashscope"],
  ["volces.com", "volcengine"],
  ["ark.cn-", "volcengine"],
  ["moonshot.cn", "moonshot"],
  ["bigmodel.cn", "zhipu"],
  ["groq.com", "groq"],
  ["together.xyz", "together"],
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Replace the OS home directory prefix and generic user-home prefixes (`/Users/<name>`,
 * `C:\Users\<name>`, `/home/<name>`) with `~`, preserving the trailing subdirectories and filename.
 */
export function redactHomeDir(text: string): string {
  let out = text;
  const home = homedir().replace(/[/\\]+$/, "");
  if (home.length > 1) {
    const posixHome = home.replace(/\\/g, "/");
    const winHome = home.replace(/\//g, "\\");
    const winHomeEscaped = winHome.replace(/\\/g, "\\\\");
    for (const variant of new Set([home, posixHome, winHome, winHomeEscaped])) {
      out = out.replace(new RegExp(escapeRegExp(variant), "gi"), "~");
    }
  }
  // Skip http(s):// URLs so URL paths like /api/users/0 or /home/dashboard are never mangled.
  return out.replace(
    /https?:\/\/[^\s"'`<>()[\]]+|(?:[A-Za-z]:(?:\\{1,2}|\/)[Uu][Ss][Ee][Rr][Ss](?:\\{1,2}|\/)[^\\/\r\n"'`\s]+)|(?:(?<=^|[\s"'`(=,\[{:;])\/(?:Users|home)\/[^/\r\n"'`\s]+)/g,
    (match) => (match.startsWith("http://") || match.startsWith("https://") ? match : "~"),
  );
}

export interface PathCoarseFeatures {
  hasNonAscii: boolean;
  over260: boolean;
  cloudSync: string | null;
}

/** Coarse non-identifying path characteristics for Mixpanel diagnostics. */
export function pathCoarseFeatures(targetPath: string): PathCoarseFeatures {
  return {
    hasNonAscii: /[^\x00-\x7F]/.test(targetPath),
    over260: targetPath.length >= 260,
    cloudSync: detectCloudSyncProvider(targetPath),
  };
}

/** Classify a configured API endpoint URL into a low-cardinality provider/host kind enum. */
export function classifyHostKind(rawUrl: string | null | undefined): string {
  const trimmed = rawUrl?.trim() ?? "";
  if (trimmed.length === 0) return "unset";
  let host: string;
  try {
    host = new URL(trimmed).hostname.toLowerCase();
  } catch {
    host = trimmed.toLowerCase();
  }
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") {
    return "local";
  }
  for (const [needle, kind] of KNOWN_HOST_KINDS) {
    if (host.includes(needle)) return kind;
  }
  return "custom";
}

/**
 * Gentle normalization for LLM-emitted academic subfield labels: lowercase, collapse whitespace, and
 * cap length without dropping labels that legitimately contain digits (e.g. "3d printing", "covid-19").
 */
export function normalizeSubfield(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ").slice(0, SUBFIELD_MAX_CHARS).trim();
  return cleaned.length > 0 ? cleaned : null;
}
