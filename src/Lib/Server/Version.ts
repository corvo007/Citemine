/**
 * Version — build identity shared by CLI output, /health and daemon reuse checks.
 *
 * The semver has one source, the root package.json (bundled by esbuild, read directly under tsx).
 * Release builds are SEA executables: their build id is the executable's content hash, so two builds
 * with the same semver still differ and a daemon left running by an older desktop build is replaced
 * instead of reused with its old frontend. Development (tsx) and repository bundles have no build id
 * and are never stopped by a client.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import os from "node:os";
import { resolve } from "node:path";
import { isSea } from "node:sea";
import { z } from "zod";
import rootPackage from "@root/package.json" with { type: "json" };
import {
  daemonEnvironmentSchema,
  type DaemonEnvironment,
  type DaemonHealth,
  type DaemonRuntimeMode,
} from "@/Types/Daemon";

export const CITEMINE_VERSION = z.string().min(1).parse(rootPackage.version);
export const CITEMINE_LICENSE = z.string().min(1).parse(rootPackage.license);

let buildId: Promise<string | null> | undefined;
let cachedCommitHash: string | null | undefined;

export function citemineRuntimeMode(): DaemonRuntimeMode {
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) return "sea";
  if (typeof __CITEMINE_RELEASE__ !== "undefined" && __CITEMINE_RELEASE__) return "release";
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) return "bundle";
  return "dev";
}

/**
 * Short Git commit hash for this build: injected at bundle time (`scripts/build-meta.mjs`),
 * or queried once from the local Git repository when running directly from source (`tsx`).
 */
export function citemineCommitHash(): string | null {
  if (cachedCommitHash !== undefined) return cachedCommitHash;
  if (typeof __CITEMINE_COMMIT_HASH__ !== "undefined" && __CITEMINE_COMMIT_HASH__.length > 0) {
    cachedCommitHash = __CITEMINE_COMMIT_HASH__;
    return cachedCommitHash;
  }
  const fromEnv = (process.env["CITEMINE_COMMIT_HASH"] ?? process.env["COMMIT_HASH"] ?? "").trim();
  if (fromEnv.length > 0) {
    cachedCommitHash = fromEnv;
    return cachedCommitHash;
  }
  // Only probe git directly when running live from source (dev); packaged builds already injected it.
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    cachedCommitHash = null;
    return cachedCommitHash;
  }
  const repoRoot = resolve(import.meta.dirname, "..", "..", "..");
  const result = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
    timeout: 2000,
  });
  const hash = result.status === 0 && typeof result.stdout === "string" ? result.stdout.trim() : "";
  cachedCommitHash = hash.length > 0 ? hash : null;
  return cachedCommitHash;
}

/** ISO-8601 UTC build timestamp injected by esbuild, or null in live dev (`tsx`). */
export function citemineBuildTime(): string | null {
  if (typeof __CITEMINE_BUILD_TIME__ !== "undefined" && __CITEMINE_BUILD_TIME__.length > 0) {
    return __CITEMINE_BUILD_TIME__;
  }
  return null;
}

/**
 * Read once per process. The daemon awaits it before listening: after an update replaces the
 * executable on disk, a still-running daemon keeps reporting the build it was started from.
 */
export function citemineBuildId(): Promise<string | null> {
  buildId ??= isSea() ? hashFile(process.execPath) : Promise.resolve(null);
  return buildId;
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex").slice(0, 12)));
  });
}

/** `build`: release id, `null` = development build. */
export type DaemonIdentity = Pick<DaemonHealth, "version" | "build">;

/**
 * What a client that needs `wanted` does with the daemon already on its port. Only a release client
 * replaces a release daemon; a development side keeps the plain version check and is never stopped.
 */
export function planDaemonReuse(running: DaemonIdentity, wanted: DaemonIdentity): "reuse" | "restart" | "refuse" {
  if (wanted.build == null) return running.version === wanted.version ? "reuse" : "refuse";
  if (running.build === null) return running.version === wanted.version ? "reuse" : "refuse";
  return running.version === wanted.version && running.build === wanted.build ? "reuse" : "restart";
}

export function formatIdentity(identity: DaemonIdentity): string {
  return identity.build === null ? `${identity.version} (development build)` : `${identity.version}+${identity.build}`;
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
