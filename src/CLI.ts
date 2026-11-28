import "dotenv/config";
/**
 * CiteMine CLI — thin HTTP client for the daemon.
 *
 * Usage:  citemine <command> [subcommand] [args...]
 *
 * Commands:
 *   library   list | create | switch | delete | rename | stats
 *   zotero    status | collections | import | export | sync
 *   papers    list | show | upload | remove | stats
 *   search    <question> [--mode local|online|hybrid] [--library <id>] [--list]
 *   dr        <question> [--library <id>] [--verbose]
 *   query     list | show | events
 *   settings  show | get | set | preset | reset | reload
 *   serve     [--daemon] [--port <n>]
 *   stop
 */

import { Command } from "commander";
import { daemonFetch, DaemonError, connectDaemon, getRemoteDaemonUrl } from "@/Lib/Server/DaemonClient";
import { registerDomainCommands } from "@/CLI/Domain";
import { globalAbort, installSigintCancel } from "@/CLI/Abort";
import { resolveDataDir } from "@/Lib/Paths";
import { CITEMINE_VERSION, citemineBuildId } from "@/Lib/Server/Version";
import { describeStartupError } from "@/Lib/Errors/StartupError";
import { die, out } from "@/CLI/Output";
import { registerLibraryCommands } from "@/CLI/Library";
import { registerPapersCommands } from "@/CLI/Papers";
import { registerSearchCommands } from "@/CLI/Search";
import { registerDrCommands } from "@/CLI/DeepResearch";
import { registerQueryCommands } from "@/CLI/Query";
import { registerZoteroCommands } from "@/CLI/Zotero";
import { registerReindexCommands } from "@/CLI/Reindex";
import { registerSettingsCommands } from "@/CLI/Settings";
import { registerBrowserCommands } from "@/CLI/Browser";
import { registerTelemetryCommands } from "@/CLI/Telemetry";
import { showTelemetryNoticeOnce } from "@/Lib/Server/TelemetryNotice";

// ─── Global abort ───

installSigintCancel();

// MCP mode (`--mcp` / `mcp`) is dispatched by src/Entry.ts before CLI loads.

// ══════════════════════════════════════════════════════════════
// PROGRAM
// ══════════════════════════════════════════════════════════════

export const program = new Command();
program.name("citemine").description("Pharma-focused cross-source evidence retrieval engine").version(CITEMINE_VERSION);
registerDomainCommands(program, globalAbort.signal);

// ─── serve / stop ───

program
  .command("serve")
  .description("Start daemon (foreground by default)")
  .option("--daemon", "Run in background")
  .option("--json", "Output desktop bootstrap JSON (requires --daemon; ensures matching version)")
  .option("--port <n>", "Port number")
  .option("--config <path>", "JSON config file for deep merge into settings")
  .option("--trace", "Enable pipeline tracing (writes to data/traces/)")
  .option("--debug", "Enable debug-level logging")
  .option(
    "--data-dir <path>",
    "Data directory (default: system app data when packaged, repository data in development)",
  )
  .option("--api-key <key>", "SiliconFlow API key for one-step provider setup")
  .option("--models-dir <path>", "ONNX models directory")
  .action(
    async (opts: {
      daemon?: boolean;
      json?: boolean;
      port?: string;
      config?: string;
      trace?: boolean;
      debug?: boolean;
      dataDir?: string;
      apiKey?: string;
      modelsDir?: string;
    }) => {
      if (opts.dataDir != null) process.env["CITEMINE_DATA_DIR"] = opts.dataDir;
      if (opts.apiKey != null) process.env["CITEMINE_API_KEY"] = opts.apiKey;
      if (opts.modelsDir != null) process.env["CITEMINE_MODELS_DIR"] = opts.modelsDir;

      const enableTrace = opts.trace === true || opts.debug === true;
      if (opts.json === true && opts.daemon !== true) die("--json requires --daemon");

      if (opts.daemon === true) {
        const build = await citemineBuildId();
        const { port, started, frontend } = await connectDaemon(
          {
            ...(opts.port != null ? { port: Number(opts.port) } : {}),
            ...(opts.json === true ? { expected: { version: CITEMINE_VERSION, build } } : {}),
          },
          enableTrace,
          opts.debug,
        );
        out(
          opts.json === true
            ? JSON.stringify({ port, version: CITEMINE_VERSION, build, started, frontend, dataDir: resolveDataDir() })
            : `Daemon running on port ${port}`,
        );
      } else {
        const { startServer } = await import("@/Lib/Server/ServerStartup");
        await startServer({
          port: opts.port != null ? Number(opts.port) : undefined,
          idleTimeoutMs: 0,
          configPath: opts.config,
          trace: enableTrace,
          logLevel: opts.debug === true ? "debug" : undefined,
          dataDir: opts.dataDir,
        });
      }
    },
  );

program
  .command("stop")
  .description("Stop the daemon")
  .action(async () => {
    const remoteUrl = getRemoteDaemonUrl();
    if (remoteUrl != null) {
      die(`Cannot stop remote CiteMine server (${remoteUrl}) via CLI; stop it on the server host.`);
    }
    try {
      await daemonFetch("/shutdown", { method: "POST", body: {} });
      out("Daemon stopped.");
    } catch {
      out("Daemon is not running.");
    }
  });

registerLibraryCommands(program);

registerPapersCommands(program);

registerSearchCommands(program);

registerDrCommands(program);

registerQueryCommands(program);

registerZoteroCommands(program);

registerReindexCommands(program);

registerSettingsCommands(program);

registerBrowserCommands(program);

registerTelemetryCommands(program);

// The first-run telemetry notice, after a command that used the daemon: not for `serve` / `stop` (no
// client session) or `telemetry` (which is how to turn it off, so it states the choice itself).
program.hook("postAction", async (_program, action) => {
  let top = action;
  while (top.parent != null && top.parent !== program) top = top.parent;
  if (["serve", "stop", "telemetry"].includes(top.name())) return;
  await showTelemetryNoticeOnce();
});

// ─── Parse and execute ───

program.parseAsync(process.argv).catch((err) => {
  if (process.argv[2] === "serve" && process.argv.includes("--json")) {
    out(JSON.stringify({ error: describeStartupError(err) }));
    process.exitCode = 1;
    return;
  }
  if (err instanceof DaemonError) {
    try {
      const body = JSON.parse(err.body) as Record<string, unknown>;
      die(((body.error ?? body.message) as string) ?? err.message);
    } catch {
      die(err.message);
    }
  }
  die(err instanceof Error ? err.message : String(err));
});
