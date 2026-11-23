import { join } from "node:path";

/**
 * How to run this program again in another role (Entry.ts dispatches on CITEMINE_ROLE): the SEA re-runs
 * its own executable, the packaged build its bundle, development Entry.ts under tsx. Used by
 * ensureDaemon to start the supervisor and by the supervisor to start the daemon.
 */
export function selfInvocation(): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
    return { command: process.execPath, args: [], env: {} };
  }
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    return { command: process.execPath, args: [join(import.meta.dirname, "citemine.js")], env: {} };
  }
  return {
    command: process.execPath,
    args: ["--import", import.meta.resolve("tsx/esm"), join(import.meta.dirname, "..", "..", "Entry.ts")],
    env: { TSX_TSCONFIG_PATH: join(import.meta.dirname, "..", "..", "..", "tsconfig.json") },
  };
}
