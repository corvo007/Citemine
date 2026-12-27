/**
 * Paths — bundled-resource, data-directory, and per-installation directory resolution
 * across runtime modes (dev tsx, bundle L2, SEA L3, Docker container).
 *
 * Directory separation rules:
 *   - macOS release:   install & telemetry at `~/Library/Application Support/citemine-install`
 *                      (never `~/Library/Preferences`, never `~/Library/Caches` so consent/ID survive cleaners)
 *   - Windows release: install & telemetry at `%LOCALAPPDATA%\citemine\Install`
 *                      (never `%APPDATA%` Roaming, avoiding AD domain quotas and cross-machine ID roaming)
 *   - Linux release:   install pointer at `$XDG_CONFIG_HOME/citemine`,
 *                      telemetry at `$XDG_STATE_HOME/citemine/telemetry` (XDG Base Directory 0.8)
 *   - Container:       telemetry at `<dataDir>/.telemetry` so upgrades/rebuilds keep installId & opt-out
 *   - Development:     install & telemetry at `<repo>/.citemine-dev-install` (outside `data/`)
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse as parsePath, relative, resolve } from "node:path";
import envPaths from "env-paths";
import { z } from "zod";
import { writeFileAtomicSync } from "@/Lib/Fs/AtomicWrite";

const dataDirPointerSchema = z.object({
  dataDir: z.string().min(1),
});

const CLOUD_SYNC_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[/\\]Library[/\\]Mobile Documents[/\\]/i, "iCloud Drive"],
  [/[/\\]Library[/\\]CloudStorage[/\\]/i, "CloudStorage"],
  [/[/\\]OneDrive(?:\s*-\s*[^/\\]+)?(?:[/\\]|$)/i, "OneDrive"],
  [/[/\\]Dropbox(?:[/\\]|$)/i, "Dropbox"],
  [/[/\\](?:Google Drive|My Drive)(?:[/\\]|$)/i, "Google Drive"],
  [/[/\\](?:Nutstore|坚果云)(?:[/\\]|$)/i, "Nutstore"],
  [/[/\\]Box(?:\s+Sync)?(?:[/\\]|$)/i, "Box"],
];

/** True when running inside a container (Dockerfile sets CITEMINE_IN_CONTAINER=1; fallback checks /.dockerenv). */
export function isRunningInContainer(): boolean {
  if (process.env["CITEMINE_IN_CONTAINER"] === "1" || process.env["CITEMINE_IN_CONTAINER"] === "true") {
    return true;
  }
  return process.platform === "linux" && existsSync("/.dockerenv");
}

function xdgDir(envName: string, fallbackSegments: readonly string[]): string {
  const raw = process.env[envName]?.trim();
  if (raw != null && raw.length > 0 && isAbsolute(raw)) return resolve(raw);
  return join(homedir(), ...fallbackSegments);
}

/**
 * Fixed per-installation directory, independent of CITEMINE_DATA_DIR and user data-dir choices.
 * Holds `data-dir.json` and centralized MCP config backups (plus telemetry on macOS/Windows).
 */
export function resolveInstallDir(): string {
  const override = process.env["CITEMINE_INSTALL_DIR"];
  if (override != null && override.trim().length > 0) return resolve(override);
  if (typeof __CITEMINE_RELEASE__ !== "undefined" && __CITEMINE_RELEASE__) {
    if (process.platform === "darwin") {
      return join(homedir(), "Library", "Application Support", "citemine-install");
    }
    if (process.platform === "win32") {
      const localAppData = process.env["LOCALAPPDATA"]?.trim();
      const base = localAppData != null && localAppData.length > 0 ? localAppData : join(homedir(), "AppData", "Local");
      return join(base, "citemine", "Install");
    }
    return join(xdgDir("XDG_CONFIG_HOME", [".config"]), "citemine");
  }
  // Development builds keep install state beside (not inside) data/ so wiping data/ never resets consent.
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    return resolve(import.meta.dirname, "..", ".citemine-dev-install");
  }
  return resolve(import.meta.dirname, "..", "..", ".citemine-dev-install");
}

/**
 * Fixed per-installation directory holding runtime provider plugins (`<installDir>/plugins`).
 * Independent of user data-dir switching; overridable via `CITEMINE_PLUGINS_DIR`.
 */
export function resolvePluginsDir(): string {
  const override = process.env["CITEMINE_PLUGINS_DIR"];
  if (override != null && override.trim().length > 0) return resolve(override);
  return join(resolveInstallDir(), "plugins");
}

/**
 * Fixed telemetry directory (state, run outbox, native crash database).
 * In containers, lives inside the mounted data volume (`<dataDir>/.telemetry`) so container rebuilds
 * preserve installId and telemetry opt-out; on host installs, never follows data-dir changes.
 */
export function resolveTelemetryDir(): string {
  const installOverride = process.env["CITEMINE_INSTALL_DIR"];
  if (installOverride != null && installOverride.trim().length > 0) {
    return join(resolve(installOverride), "telemetry");
  }
  if (isRunningInContainer()) {
    return join(resolveDataDir(), ".telemetry");
  }
  if (typeof __CITEMINE_RELEASE__ !== "undefined" && __CITEMINE_RELEASE__ && process.platform === "linux") {
    return join(xdgDir("XDG_STATE_HOME", [".local", "state"]), "citemine", "telemetry");
  }
  return join(resolveInstallDir(), "telemetry");
}

function dataDirPointerPath(): string {
  return join(resolveInstallDir(), "data-dir.json");
}

/** Default data directory before any environment variable or user selection. */
export function defaultDataDir(): string {
  if (typeof __CITEMINE_RELEASE__ !== "undefined" && __CITEMINE_RELEASE__) {
    return envPaths("citemine", { suffix: "" }).data;
  }
  // dist/citemine.js → repo root is one level up; src/Lib/Paths.ts → two.
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    return resolve(import.meta.dirname, "..", "data");
  }
  return resolve(import.meta.dirname, "..", "..", "data");
}

/** Whether CITEMINE_DATA_DIR is set explicitly by the user/environment and therefore overrides UI selection. */
export function isDataDirLockedByEnv(): boolean {
  const override = process.env["CITEMINE_DATA_DIR"];
  return override != null && override.trim().length > 0;
}

/** Reads the user-selected custom data directory from the fixed install directory, or null if unset/invalid. */
export function readCustomDataDir(): string | null {
  const pointer = dataDirPointerPath();
  if (!existsSync(pointer)) return null;
  try {
    const parsed = dataDirPointerSchema.safeParse(JSON.parse(readFileSync(pointer, "utf8")));
    if (!parsed.success) return null;
    const trimmed = parsed.data.dataDir.trim();
    if (trimmed.length === 0 || !isAbsolute(trimmed)) return null;
    return resolve(trimmed);
  } catch {
    return null;
  }
}

/** Resolve symlinks along an existing path or its deepest existing ancestor so symlinks cannot bypass path guards. */
function resolveRealPath(target: string): string {
  const abs = resolve(target);
  const tail: string[] = [];
  let cursor = abs;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) return abs;
    tail.unshift(relative(parent, cursor));
    cursor = parent;
  }
  try {
    const realBase = realpathSync(cursor);
    return tail.length > 0 ? join(realBase, ...tail) : realBase;
  } catch {
    return abs;
  }
}

function isSameOrInside(candidate: string, ancestor: string): boolean {
  const check = (c: string, a: string): boolean => {
    const rel = relative(resolve(a), resolve(c));
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  };
  return check(candidate, ancestor) || check(resolveRealPath(candidate), resolveRealPath(ancestor));
}

/** True only when `candidate` is a strict child of `ancestor` both lexically and after symlink resolution. */
export function isPathStrictlyInside(candidate: string, ancestor: string): boolean {
  const checkStrict = (c: string, a: string): boolean => {
    const rel = relative(resolve(a), resolve(c));
    return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
  };
  return checkStrict(candidate, ancestor) && checkStrict(resolveRealPath(candidate), resolveRealPath(ancestor));
}

export function detectCloudSyncProvider(targetDir: string): string | null {
  for (const [pattern, name] of CLOUD_SYNC_PATTERNS) {
    if (pattern.test(targetDir)) return name;
  }
  return null;
}

function validateCustomDataDir(normalized: string): void {
  // Reject UNC network shares on Windows (SQLite WAL does not support network filesystems).
  if (normalized.startsWith("\\\\") || normalized.startsWith("//")) {
    throw new Error("Network shares are not supported for the CiteMine data directory.");
  }
  const realTarget = resolveRealPath(normalized);
  // Reject filesystem root or user home root directly (checking both lexical and symlink-resolved targets).
  if (parsePath(normalized).root === normalized || parsePath(realTarget).root === realTarget) {
    throw new Error("Please choose a dedicated subfolder rather than a drive or filesystem root.");
  }
  if (resolve(normalized) === resolve(homedir()) || realTarget === resolveRealPath(homedir())) {
    throw new Error("Please choose a dedicated subfolder rather than your home folder root.");
  }
  if (isSameOrInside(normalized, tmpdir())) {
    throw new Error("Temporary folders cannot be used as the CiteMine data directory.");
  }
  if (isSameOrInside(normalized, resolveInstallDir()) || isSameOrInside(normalized, resolveTelemetryDir())) {
    throw new Error("Data directory cannot be placed inside CiteMine's internal installation folder.");
  }
  // Reject placing data inside the packaged application bundle or executable directory (lost on upgrades).
  const execDir = dirname(process.execPath);
  const appBundleIdx = process.execPath.indexOf(".app/");
  const bundleRoot = appBundleIdx >= 0 ? process.execPath.slice(0, appBundleIdx + 4) : null;
  if (
    (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__ && isSameOrInside(normalized, execDir)) ||
    (bundleRoot != null && isSameOrInside(normalized, bundleRoot))
  ) {
    throw new Error("Data directory cannot be placed inside the CiteMine application folder.");
  }
  if (existsSync(normalized)) {
    const stat = statSync(normalized);
    if (!stat.isDirectory()) {
      throw new Error("Selected path is a file, not a directory.");
    }
  } else {
    mkdirSync(normalized, { recursive: true });
  }
  // Verify real write access so a pre-existing read-only folder cannot brick the next startup.
  const probe = join(normalized, `.citemine-write-probe-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    writeFileSync(probe, "ok", "utf8");
    rmSync(probe, { force: true });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Directory is not writable: ${reason}`);
  }
}

export interface WriteDataDirResult {
  dataDir: string;
  cloudSyncProvider: string | null;
}

/**
 * Persists a user-chosen data directory (or clears it back to default when null / equal to default).
 * Does not change the active directory of the running process — callers prompt for a restart so
 * SQLite, LanceDB, models, and logs stay on one consistent directory until reboot.
 */
export function writeCustomDataDir(dir: string | null): WriteDataDirResult {
  const pointer = dataDirPointerPath();
  const fallback = resolve(defaultDataDir());
  if (dir == null || dir.trim().length === 0) {
    rmSync(pointer, { force: true });
    return { dataDir: fallback, cloudSyncProvider: null };
  }
  const trimmed = dir.trim();
  if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) {
    throw new Error("Network shares are not supported for the CiteMine data directory.");
  }
  if (!isAbsolute(trimmed)) {
    throw new Error("Data directory must be an absolute path");
  }
  const normalized = resolve(trimmed);
  if (normalized === fallback) {
    rmSync(pointer, { force: true });
    return { dataDir: fallback, cloudSyncProvider: null };
  }
  validateCustomDataDir(normalized);
  writeFileAtomicSync(pointer, `${JSON.stringify({ dataDir: normalized }, null, 2)}\n`);
  return { dataDir: normalized, cloudSyncProvider: detectCloudSyncProvider(normalized) };
}

/**
 * Data directory that the next startup will use (CITEMINE_DATA_DIR > user selection > default).
 * Unlike resolveDataDir(), this always reflects the latest saved pointer file.
 */
export function resolveConfiguredDataDir(): string {
  const override = process.env["CITEMINE_DATA_DIR"];
  if (override != null && override.trim().length > 0) return resolve(override);
  return readCustomDataDir() ?? defaultDataDir();
}

// Locked on first non-env resolveDataDir() call so saving a new data directory mid-run never splits
// the running daemon across two directories (DB on the old one, logs/models on the new one).
let cachedProcessDataDir: string | null = null;
let cachedInstallDirForDataDir: string | null = null;

/**
 * Shared by DB, CLI, MCP and daemon discovery; independent of the launch directory.
 * Priority: CITEMINE_DATA_DIR > CITEMINE_RESOLVED_DATA_DIR (parent→child handoff) > data-dir.json > default.
 */
export function resolveDataDir(): string {
  const override = process.env["CITEMINE_DATA_DIR"];
  if (override != null && override.trim().length > 0) return resolve(override);
  const inherited = process.env["CITEMINE_RESOLVED_DATA_DIR"];
  if (inherited != null && inherited.trim().length > 0) return resolve(inherited);
  const installDir = resolveInstallDir();
  if (cachedProcessDataDir == null || cachedInstallDirForDataDir !== installDir) {
    cachedProcessDataDir = readCustomDataDir() ?? defaultDataDir();
    cachedInstallDirForDataDir = installDir;
  }
  return cachedProcessDataDir;
}

/** Test helper to clear the in-process data-dir latch after mutating pointer files. */
export function resetActiveDataDirCacheForTest(): void {
  cachedProcessDataDir = null;
  cachedInstallDirForDataDir = null;
}

/** Whether `dataDir` differs from the default resolved directory for this runtime mode. */
export function isCustomDataDir(dataDir: string): boolean {
  return resolve(dataDir) !== resolve(defaultDataDir());
}

function resourceRoot(): string {
  const override = process.env["CITEMINE_RESOURCES_DIR"];
  if (override != null && override.length > 0) return override;

  // SEA single-exe: the script is embedded (no file path), resources sit next to
  // the exe. In a SEA, __dirname === dirname(process.execPath).
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
    return join(dirname(process.execPath), "resources");
  }

  const here = import.meta.dirname;
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    // Bundled entry (and any shared chunk) lives in dist/, beside resources/.
    return join(here, "resources");
  }
  // src/Lib/Paths.ts → repo root is two levels up.
  return join(here, "..", "..", "resources");
}

/** Absolute path to a bundled resource, e.g. resolveResource("doi-prefixes.json"). */
export function resolveResource(...segments: string[]): string {
  return join(resourceRoot(), ...segments);
}
