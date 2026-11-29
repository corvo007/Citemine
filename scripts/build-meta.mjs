/**
 * scripts/build-meta.mjs — shared build-time metadata for esbuild bundles (build.mjs, build-sea.mjs).
 *
 * Captures the short Git commit hash (honoring CITEMINE_COMMIT_HASH / COMMIT_HASH env overrides for
 * CI or archive builds without a .git directory), the UTC build timestamp and the telemetry keys.
 */

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function resolveCommitHash() {
  const fromEnv = (process.env.CITEMINE_COMMIT_HASH ?? process.env.COMMIT_HASH ?? "").trim();
  if (fromEnv.length > 0) return fromEnv;
  const result = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    timeout: 2000,
  });
  if (result.status === 0 && typeof result.stdout === "string") {
    const hash = result.stdout.trim();
    if (hash.length > 0) return hash;
  }
  return "";
}

export function buildMetadataDefines() {
  return {
    __CITEMINE_COMMIT_HASH__: JSON.stringify(resolveCommitHash()),
    __CITEMINE_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    // Telemetry keys only in builds whose environment has them (release CI secrets); see src/Lib/Telemetry/Config.ts.
    __CITEMINE_SENTRY_DSN__: JSON.stringify((process.env.CITEMINE_SENTRY_DSN ?? "").trim()),
    __CITEMINE_MIXPANEL_TOKEN__: JSON.stringify((process.env.CITEMINE_MIXPANEL_TOKEN ?? "").trim()),
    __CITEMINE_RUN_COLLECTOR_URL__: JSON.stringify((process.env.CITEMINE_RUN_COLLECTOR_URL ?? "").trim()),
  };
}
