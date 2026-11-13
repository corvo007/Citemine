/**
 * Paths — bundled-resource resolution that works across runtime modes.
 *
 *   dev (tsx):        this file is src/Lib/Paths.ts → resources at <repo>/resources
 *   bundle (L2):      this file folds into dist/<entry>.js → resources at <dist>/resources
 *   SEA (L3, future): resources extracted beside the exe → resources at <execdir>/resources
 *
 * Why this exists: the daemon forks with an arbitrary cwd, so `process.cwd()`
 * is unreliable, and bundling collapses the source tree so `import.meta.url`
 * relative paths (`../../resources/...`) no longer point at the repo. Both
 * failure modes funnel through one resolver here.
 *
 * `__CITEMINE_PACKAGED__` is replaced with `true` by esbuild's `define` at build
 * time and is `undefined` under tsx; the `typeof` guard avoids a ReferenceError
 * in dev. `CITEMINE_RESOURCES_DIR` overrides everything (tests, custom installs).
 */

import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import envPaths from "env-paths";

function currentDir(): string {
  return import.meta.dirname ?? (import.meta.url ? dirname(fileURLToPath(import.meta.url)) : process.cwd());
}

/**
 * Shared by DB, CLI, MCP and daemon discovery; independent of the launch directory.
 * Release builds use the system app-data directory; development (tsx, or the repo's
 * dist/ bundle that the MCP runs) uses the repository's data/.
 */
export function resolveDataDir(): string {
  const override = process.env["CITEMINE_DATA_DIR"];
  if (override != null && override.length > 0) return resolve(override);
  if (typeof __CITEMINE_RELEASE__ !== "undefined" && __CITEMINE_RELEASE__) {
    return envPaths("citemine", { suffix: "" }).data;
  }
  // dist/citemine.js → repo root is one level up; src/Lib/Paths.ts → two.
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    return resolve(currentDir(), "..", "data");
  }
  return resolve(currentDir(), "..", "..", "data");
}

function resourceRoot(): string {
  const override = process.env["CITEMINE_RESOURCES_DIR"];
  if (override != null && override.length > 0) return override;

  // SEA single-exe: the script is embedded (no file path), resources sit next to
  // the exe. In a SEA, __dirname === dirname(process.execPath).
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
    return join(dirname(process.execPath), "resources");
  }

  const here = currentDir();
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
