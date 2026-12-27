/**
 * scripts/sourcemaps.mjs — source maps for crash reports, in release builds only.
 *
 * With SENTRY_AUTH_TOKEN set (release CI), the bundles are built with maps beside them (never referenced
 * from the code); `uploadSourceMaps` then writes a debug ID into each bundle and its map
 * (`sentry-cli sourcemaps inject`), uploads the maps, and deletes them, so a report's stack shows the
 * TypeScript source while no map ships. Without the token nothing is built or sent.
 *
 * Sentry's org and project come from SENTRY_ORG / SENTRY_PROJECT (default corvo007 / citemine);
 * SENTRY_URL selects a region host if the token needs one.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// @sentry/cli is a lockfile-pinned devDependency so SENTRY_AUTH_TOKEN never reaches an on-the-fly npx fetch.
const SENTRY_CLI_ENTRY = join(root, "node_modules", "@sentry", "cli", "bin", "sentry-cli");
const SENTRY_CLI_BIN = join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "sentry-cli.cmd" : "sentry-cli",
);

export function sourceMapsWanted() {
  return (process.env.SENTRY_AUTH_TOKEN ?? "").trim().length > 0;
}

/** The release name the daemon and the page report under (src/Lib/Telemetry/Telemetry.ts releaseName). */
function releaseName() {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return `citemine@${version}`;
}

/** The .js/.cjs bundles in `dir` (not recursive) that have a map beside them. */
function bundlesWithMaps(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.c?js$/.test(name) && existsSync(join(dir, `${name}.map`)))
    .map((name) => join(dir, name));
}

function sentryCli(args) {
  const env = {
    ...process.env,
    SENTRY_ORG: process.env.SENTRY_ORG ?? "corvo007",
    SENTRY_PROJECT: process.env.SENTRY_PROJECT ?? "citemine",
  };
  let result;
  if (existsSync(SENTRY_CLI_ENTRY)) {
    result = spawnSync(process.execPath, [SENTRY_CLI_ENTRY, ...args], { stdio: "inherit", env });
  } else if (existsSync(SENTRY_CLI_BIN)) {
    result = spawnSync(SENTRY_CLI_BIN, args, {
      stdio: "inherit",
      shell: process.platform === "win32",
      env,
    });
  } else {
    throw new Error(`@sentry/cli is not installed in ${join(root, "node_modules")}; run yarn install first`);
  }
  if (result.error != null) throw result.error;
  if (result.status !== 0) throw new Error(`sentry-cli ${args[0]} ${args[1]} failed (exit ${result.status})`);
}

/**
 * Inject debug IDs into the bundles in `dirs`, upload their maps, delete the maps. Must run before the
 * bundles are copied anywhere else (a SEA blob embeds them), since the injection changes the files.
 */
export function uploadSourceMaps(dirs) {
  if (!sourceMapsWanted()) return;
  const files = dirs.flatMap(bundlesWithMaps);
  if (files.length === 0) throw new Error(`SENTRY_AUTH_TOKEN is set but no bundle with a map is in ${dirs.join(", ")}`);
  const maps = files.map((file) => `${file}.map`);
  console.log(`→ source maps: injecting debug IDs and uploading ${maps.length} maps (${releaseName()})…`);
  // The maps are named too: the bundles carry no sourceMappingURL, so sentry-cli cannot find them itself.
  sentryCli(["sourcemaps", "inject", ...files, ...maps]);
  sentryCli(["sourcemaps", "upload", "--release", releaseName(), ...files, ...maps]);
  for (const map of maps) rmSync(map);
}

// `node scripts/sourcemaps.mjs <dir>…`: the frontend build's last step (frontend/package.json).
if (process.argv[1] != null && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  uploadSourceMaps(process.argv.slice(2).map((dir) => resolve(dir)));
}
