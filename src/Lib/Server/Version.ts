/**
 * Version — build identity shared by CLI output, /health and daemon reuse checks.
 *
 * The semver has one source, the root package.json (bundled by esbuild, read directly under tsx).
 * Release builds are SEA executables: their build id is the executable's content hash, so two builds
 * with the same semver still differ and a daemon left running by an older desktop build is replaced
 * instead of reused with its old frontend. Development (tsx) and repository bundles have no build id
 * and are never stopped by a client.
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { isSea } from "node:sea";
import { z } from "zod";
import rootPackage from "@root/package.json" with { type: "json" };
import type { DaemonHealth } from "@/Types/Daemon";

export const CITEMINE_VERSION = z.string().min(1).parse(rootPackage.version);

let buildId: Promise<string | null> | undefined;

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

/** `build`: release id, `null` = development build, absent = daemon older than build ids. */
export type DaemonIdentity = Pick<DaemonHealth, "version" | "build">;

/**
 * What a client that needs `wanted` does with the daemon already on its port. Only a release client
 * replaces a release daemon; a development side keeps the plain version check and is never stopped.
 */
export function planDaemonReuse(running: DaemonIdentity, wanted: DaemonIdentity): "reuse" | "restart" | "refuse" {
  if (wanted.build == null) return running.version === wanted.version ? "reuse" : "refuse";
  if (running.build === undefined) return "refuse";
  if (running.build === null) return running.version === wanted.version ? "reuse" : "refuse";
  return running.version === wanted.version && running.build === wanted.build ? "reuse" : "restart";
}

export function formatIdentity(identity: DaemonIdentity): string {
  if (identity.build === undefined) return `${identity.version} (no build id; older than 2026-10-31)`;
  return identity.build === null ? `${identity.version} (development build)` : `${identity.version}+${identity.build}`;
}
