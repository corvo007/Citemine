/**
 * Entry — single bundled entry point for the packaged distribution.
 *
 * One `citemine.js` serves every role, dispatched at startup:
 *   - daemon: CITEMINE_ROLE=daemon  (set by ensureDaemon when it forks the server)
 *   - MCP:    `citemine mcp` / `citemine --mcp`  (stdio server for IDE agents)
 *   - CLI:    everything else  (commander)
 *
 * Each branch dynamically imports the module that owns the role, so only the
 * selected role's startup code runs. esbuild bundles all three into the single
 * citemine.js (no code-splitting) — the dispatch just defers execution.
 *
 * This is also the SEA-friendly shape: an eventual single exe re-enters itself
 * by role, no separate daemon.js/mcp.js entries to resolve.
 */

if (process.env["CITEMINE_ROLE"] === "daemon") {
  await import("@/Daemon");
} else if (process.argv[2] === "mcp" || process.argv.includes("--mcp")) {
  await import("@/MCP");
} else {
  await import("@/CLI");
}
