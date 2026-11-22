/**
 * Entry — single bundled entry point for the packaged distribution (L2 zip + L3 SEA).
 *
 * One `citemine.js` (ESM) / embedded SEA script (CJS) serves every role,
 * dispatched at startup:
 *   - supervisor: CITEMINE_ROLE=supervisor  (detached by ensureDaemon; starts and watches the daemon)
 *   - daemon: CITEMINE_ROLE=daemon  (set by the supervisor when it starts the server)
 *   - MCP:    `citemine mcp` / `citemine --mcp`  (stdio server for IDE agents)
 *   - CLI:    everything else  (commander)
 *
 * Each branch dynamically imports the module that owns the role, so only the
 * selected role's startup code runs. esbuild bundles all three into the single
 * output (no code-splitting). No top-level await — SEA's main script must be CJS,
 * where top-level await is illegal; an async dispatch() + .catch() works in both.
 */

function dispatch(): Promise<unknown> {
  if (process.env["CITEMINE_ROLE"] === "supervisor") return import("@/Supervisor");
  if (process.env["CITEMINE_ROLE"] === "daemon") return import("@/Daemon");
  if (process.argv[2] === "mcp" || process.argv.includes("--mcp")) return import("@/MCP");
  return import("@/CLI");
}

dispatch().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
