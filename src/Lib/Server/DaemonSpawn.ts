import { join } from "node:path";

/**
 * Native crash reporting's signal handler would take V8's WebAssembly bounds traps for crashes, so the
 * daemon runs with bounds checked in code instead (src/Lib/Native/CrashReporting.ts).
 */
export const WASM_TRAP_HANDLER_OFF = "--disable-wasm-trap-handler";

/**
 * How to run this program again in another role (Entry.ts dispatches on CITEMINE_ROLE): the SEA re-runs
 * its own executable, the packaged build its bundle, development Entry.ts under tsx. Used by
 * ensureDaemon to start the supervisor and by the supervisor to start the daemon.
 */
export function selfInvocation(): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  // The SEA carries --disable-wasm-trap-handler in its own execArgv (scripts/build-sea.mjs).
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
    return { command: process.execPath, args: [], env: {} };
  }
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    return {
      command: process.execPath,
      args: [WASM_TRAP_HANDLER_OFF, join(import.meta.dirname, "citemine.js")],
      env: {},
    };
  }
  return {
    command: process.execPath,
    args: [
      WASM_TRAP_HANDLER_OFF,
      "--import",
      import.meta.resolve("tsx/esm"),
      join(import.meta.dirname, "..", "..", "Entry.ts"),
    ],
    env: { TSX_TSCONFIG_PATH: join(import.meta.dirname, "..", "..", "..", "tsconfig.json") },
  };
}
