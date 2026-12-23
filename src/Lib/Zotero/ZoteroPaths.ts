import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { log } from "@/Lib/Logger";
import type { ZoteroConfig } from "@/Types/Settings";

export const ZOTERO_ATTACHMENTS_PREFIX = "attachments:";

/** Parse `user_pref("extensions.zotero.baseAttachmentPath", "...")` from a Zotero prefs.js file. */
export function parseZoteroBaseAttachmentPath(prefsContent: string): string | null {
  const pattern = /user_pref\(\s*"extensions\.zotero\.baseAttachmentPath"\s*,\s*("(?:[^"\\]|\\.)*")\s*\)/gu;
  let lastRaw: string | null = null;
  for (const match of prefsContent.matchAll(pattern)) {
    if (match[1] != null) lastRaw = match[1];
  }
  if (lastRaw == null) return null;
  try {
    const parsed: unknown = JSON.parse(lastRaw);
    if (typeof parsed !== "string") return null;
    const trimmed = parsed.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch (err) {
    log.warn({ module: "Zotero" }, `Failed to parse Zotero baseAttachmentPath pref: ${(err as Error).message}`);
    return null;
  }
}

/** Candidate Zotero profile root directories across macOS, Linux, and Windows. */
function zoteroProfileRoots(platform: NodeJS.Platform = process.platform, home: string = homedir()): string[] {
  if (platform === "darwin") return [join(home, "Library", "Application Support", "Zotero")];
  if (platform === "win32") {
    const appData = process.env["APPDATA"] ?? join(home, "AppData", "Roaming");
    return [join(appData, "Zotero", "Zotero")];
  }
  return [join(home, ".zotero", "zotero")];
}

/** Collect prefs.js paths under a Zotero profile root, preferring the default profile in profiles.ini. */
function findPrefsFiles(rootDir: string): string[] {
  if (!existsSync(rootDir)) return [];
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (prefsPath: string) => {
    if (!seen.has(prefsPath) && existsSync(prefsPath)) {
      seen.add(prefsPath);
      ordered.push(prefsPath);
    }
  };

  const iniPath = join(rootDir, "profiles.ini");
  if (existsSync(iniPath)) {
    try {
      const ini = readFileSync(iniPath, "utf8");
      for (const match of ini.matchAll(/^Default=([^\r\n]+)$/gmu)) {
        const rel = match[1]?.trim();
        if (rel != null && rel.length > 0 && rel !== "1" && rel !== "0") {
          add(join(rootDir, rel, "prefs.js"));
        }
      }
      for (const block of ini.split(/\r?\n\s*\r?\n/u)) {
        const pathMatch = /^Path=([^\r\n]+)$/mu.exec(block);
        if (pathMatch?.[1] == null) continue;
        const isRelative = !/^IsRelative=0$/mu.test(block);
        const profileDir = isRelative ? join(rootDir, pathMatch[1].trim()) : pathMatch[1].trim();
        if (/^Default=1$/mu.test(block)) add(join(profileDir, "prefs.js"));
      }
    } catch (err) {
      log.warn({ module: "Zotero" }, `Cannot read ${iniPath}: ${(err as Error).message}`);
    }
  }

  const profilesDir = join(rootDir, "Profiles");
  const scanDir = existsSync(profilesDir) ? profilesDir : rootDir;
  try {
    const candidates = readdirSync(scanDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(scanDir, entry.name, "prefs.js"))
      .filter((p) => existsSync(p))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const p of candidates) add(p);
  } catch (err) {
    log.warn({ module: "Zotero" }, `Cannot scan Zotero profiles in ${scanDir}: ${(err as Error).message}`);
  }
  return ordered;
}

/**
 * Detect Zotero's Linked Attachment Base Directory (`extensions.zotero.baseAttachmentPath`),
 * checking `CITEMINE_ZOTERO_BASE_ATTACHMENT_PATH` first and then local Zotero `prefs.js` files.
 */
export function detectZoteroBaseAttachmentPath(roots: string[] = zoteroProfileRoots()): string | null {
  const envBase = process.env["CITEMINE_ZOTERO_BASE_ATTACHMENT_PATH"]?.trim();
  if (envBase != null && envBase.length > 0) return envBase;
  for (const rootDir of roots) {
    for (const prefsPath of findPrefsFiles(rootDir)) {
      try {
        const base = parseZoteroBaseAttachmentPath(readFileSync(prefsPath, "utf8"));
        if (base != null) return base;
      } catch (err) {
        log.warn({ module: "Zotero" }, `Cannot read ${prefsPath}: ${(err as Error).message}`);
      }
    }
  }
  return null;
}

/**
 * Resolve a Zotero linked_file attachment path. When Zotero stores a relative path using its
 * Linked Attachment Base Directory (`attachments:sub/file.pdf`), expand it against `baseAttachmentPath`.
 * Returns null if the path uses `attachments:` and no base directory is known.
 */
export function resolveZoteroAttachmentPath(path: string, baseAttachmentPath: string | null): string | null {
  if (!path.startsWith(ZOTERO_ATTACHMENTS_PREFIX)) return path;
  const base = baseAttachmentPath?.trim();
  if (base == null || base.length === 0) return null;
  const rel = path.slice(ZOTERO_ATTACHMENTS_PREFIX.length).replace(/^[/\\]+/u, "");
  if (rel.length === 0) return null;
  const normalizedBase = base.replace(/\\/gu, "/").replace(/\/+$/u, "");
  const normalizedRel = rel.replace(/\\/gu, "/");
  return `${normalizedBase}/${normalizedRel}`;
}

/** Both sides may use different OS path syntax; match complete roots, longest first. */
export function mapZoteroFilePath(
  path: string,
  mappings: ZoteroConfig["pathMappings"],
  direction: "toCitemine" | "toZotero",
): string {
  const from = direction === "toCitemine" ? "zoteroPath" : "citeminePath";
  const to = direction === "toCitemine" ? "citeminePath" : "zoteroPath";
  const normalize = (value: string) => posix.normalize(value.replace(/\\/g, "/")).replace(/\/$/, "");
  const value = normalize(path);
  const ordered = mappings.toSorted((a, b) => normalize(b[from]).length - normalize(a[from]).length);
  for (const entry of ordered) {
    const root = normalize(entry[from]);
    const insensitive = /^[A-Za-z]:/.test(root);
    const candidate = insensitive ? value.toLowerCase() : value;
    const prefix = insensitive ? root.toLowerCase() : root;
    if (candidate === prefix || candidate.startsWith(`${prefix}/`)) {
      return normalize(entry[to]) + value.slice(root.length);
    }
  }
  return path;
}
