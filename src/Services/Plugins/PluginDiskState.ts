/**
 * Disk state, `.trash` / `.staging` sweeps, symlink-safe deletion, and OS folder launching
 * for `<installDir>/plugins`.
 */

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { AuthError, BadRequestError } from "@/Lib/Errors/ApiError";
import { writeFileAtomicSync } from "@/Lib/Fs/AtomicWrite";
import { log } from "@/Lib/Logger";
import { isPathStrictlyInside, isRunningInContainer, resolvePluginsDir } from "@/Lib/Paths";
import { MAX_MAIN_BUNDLE_BYTES } from "@/Lib/Plugins/PluginLoader";
import { isAuthEnabled, isRemoteAccessConfigured } from "@/Lib/Server/LocalServerSecurity";
import { pluginIdSchema, pluginRegisteredProvidersSchema } from "@/Types/Plugins";

const MAX_MANIFEST_BYTES = 256 * 1024;

const pluginStateFileSchema = z.object({
  enabled: z.record(z.string(), z.boolean()).default({}),
  registeredProviders: z.record(z.string(), pluginRegisteredProvidersSchema).default({}),
});
export type PluginStateFile = z.infer<typeof pluginStateFileSchema>;

export function isPluginSafeMode(): boolean {
  const raw = process.env["CITEMINE_SAFE_MODE"];
  return raw === "1" || raw === "true";
}

/**
 * Guard for `.zip` plugin installation:
 * CiteMine follows a single-user / trusted-operator model (`localServerSecurity` uniformly enforces
 * `Host`, `Origin`, and `CITEMINE_AUTH_TOKEN` across all `/api/*` endpoints, including local Docker
 * on `127.0.0.1:3000`). Only `CITEMINE_SAFE_MODE=1` blocks plugin code installation/activation.
 */
export function assertPluginImportAllowed(): void {
  if (isPluginSafeMode()) {
    throw new BadRequestError("Plugin installation is disabled while CITEMINE_SAFE_MODE=1 is active");
  }
}

function stateFilePath(pluginsDir: string): string {
  return join(pluginsDir, "state.json");
}

/**
 * Read `plugins/state.json`. Per `2026-12-27-runtime-provider-plugins.md` §4.1, an empty or corrupt
 * `state.json` logs a warning and self-heals to default-enabled (`CITEMINE_SAFE_MODE=1` remains the
 * explicit escape hatch).
 */
export function readPluginState(pluginsDir: string): PluginStateFile {
  const path = stateFilePath(pluginsDir);
  if (!existsSync(path)) {
    return { enabled: {}, registeredProviders: {} };
  }
  try {
    const raw = readFileSync(path, "utf8").trim();
    if (raw.length === 0) {
      return { enabled: {}, registeredProviders: {} };
    }
    const parsed = pluginStateFileSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    log.warn({ module: "PluginManager" }, "plugins/state.json failed schema check; self-healing to defaults");
    return { enabled: {}, registeredProviders: {} };
  } catch (err) {
    log.warn({ module: "PluginManager", err }, "Corrupt plugins/state.json encountered; self-healing to defaults");
    return { enabled: {}, registeredProviders: {} };
  }
}

export function writePluginState(pluginsDir: string, state: PluginStateFile): void {
  writeFileAtomicSync(stateFilePath(pluginsDir), `${JSON.stringify(state, null, 2)}\n`);
}

export function sweepStagingAndTrash(pluginsDir: string): void {
  const stagingDir = join(pluginsDir, ".staging");
  if (existsSync(stagingDir)) {
    try {
      for (const entry of readdirSync(stagingDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith("backup-")) continue;
        // Format: backup-<pluginId>-<8hex>
        const match = /^backup-([a-z0-9][a-z0-9_-]{0,63})-[0-9a-f]{8}$/.exec(entry.name);
        const pluginId = match?.[1];
        if (pluginId == null || !pluginIdSchema.safeParse(pluginId).success) continue;
        const finalDir = join(pluginsDir, pluginId);
        if (!pathExistsLexically(finalDir)) {
          const backupPath = join(stagingDir, entry.name);
          renameSync(backupPath, finalDir);
          log.warn(
            { module: "PluginManager", plugin: pluginId },
            `Recovered interrupted plugin upgrade backup for "${pluginId}"`,
          );
        }
      }
    } catch (err) {
      log.warn({ module: "PluginManager", err }, "Could not inspect plugins/.staging for interrupted backups");
    }
  }

  for (const folder of [".trash", ".staging"]) {
    const target = join(pluginsDir, folder);
    if (!existsSync(target)) continue;
    try {
      rmSync(target, { recursive: true, force: true });
    } catch (err) {
      log.warn({ module: "PluginManager", err }, `Deferred cleanup of plugins/${folder} incomplete`);
    }
  }
}

export function computeDirFingerprint(pluginDir: string, mainFile: string): string {
  const manifestPath = join(pluginDir, "manifest.json");
  const manifestStat = statSync(manifestPath);
  if (!manifestStat.isFile() || manifestStat.size > MAX_MANIFEST_BYTES) {
    throw new BadRequestError("manifest.json must be a regular file <= 256 KB");
  }
  const mainPath = join(pluginDir, mainFile);
  let mainStat;
  try {
    mainStat = statSync(mainPath);
  } catch {
    throw new BadRequestError(`Entrypoint "${mainFile}" not found`);
  }
  if (!mainStat.isFile()) {
    throw new BadRequestError(`Entrypoint "${mainFile}" is not a regular file`);
  }
  if (mainStat.size > MAX_MAIN_BUNDLE_BYTES) {
    throw new BadRequestError(`Entrypoint "${mainFile}" exceeds 10 MB limit`);
  }

  const hash = createHash("sha256");
  hash.update(readFileSync(manifestPath));
  hash.update("\0");
  hash.update(readFileSync(mainPath));
  return hash.digest("hex");
}

export function pathExistsLexically(targetPath: string): boolean {
  try {
    lstatSync(targetPath);
    return true;
  } catch (err) {
    const code = err instanceof Error && "code" in err ? String(err.code) : "";
    if (code === "ENOENT") return false;
    throw err;
  }
}

export function safeRemovePathSync(targetPath: string, pluginsRoot: string): void {
  if (!pathExistsLexically(targetPath)) return;
  const st = lstatSync(targetPath);
  if (st.isSymbolicLink()) {
    unlinkSync(targetPath);
    return;
  }
  if (!isPathStrictlyInside(targetPath, pluginsRoot)) {
    throw new BadRequestError("Refusing to delete path outside plugins directory");
  }
  rmSync(targetPath, { recursive: true, force: true });
}

/**
 * Remove a plugin folder or symlink safely:
 * - Symlinks are ALWAYS `unlink`ed directly, never recursing into the linked target source folder.
 * - Real directories verify strict path containment and fall back to `.trash/<id>` on Windows `EPERM`/`EBUSY`.
 */
export async function removePluginTargetOnUninstall(
  pluginId: string,
  targetPath: string,
  pluginsDir: string,
): Promise<void> {
  if (!pathExistsLexically(targetPath)) return;
  const targetStat = lstatSync(targetPath);

  if (targetStat.isSymbolicLink()) {
    unlinkSync(targetPath);
    return;
  }

  if (!isPathStrictlyInside(targetPath, pluginsDir)) {
    throw new BadRequestError("Refusing to remove directory outside plugins root");
  }
  try {
    await rm(targetPath, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  } catch (err) {
    const code = err instanceof Error && "code" in err ? String(err.code) : "";
    if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
      const trashDir = join(pluginsDir, ".trash");
      mkdirSync(trashDir, { recursive: true });
      renameSync(targetPath, join(trashDir, `${pluginId}-${Date.now()}-${randomBytes(3).toString("hex")}`));
    } else {
      throw err;
    }
  }
}

export function openPluginsDirectory(): { pluginsDir: string } {
  if (isRunningInContainer() || isAuthEnabled() || isRemoteAccessConfigured()) {
    throw new AuthError("Opening local folders is only supported on local desktop/host installations");
  }
  const pluginsDir = resolvePluginsDir();
  mkdirSync(pluginsDir, { recursive: true });
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open";
  const child = spawn(command, [pluginsDir], { detached: true, stdio: "ignore" });
  child.on("error", (err) => {
    log.warn({ module: "PluginManager", err }, `Could not launch file manager for ${pluginsDir}`);
  });
  child.unref();
  return { pluginsDir };
}
