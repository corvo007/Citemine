/** `citemine browser`: the signed-in browser connector (status, pair, save). */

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

import type { Command } from "commander";
import { ensureDaemon, daemonFetch } from "@/Lib/Server/DaemonClient";
import { globalAbort, setActiveCancel } from "@/CLI/Abort";
import { out, requireLibrary } from "@/CLI/Output";

export function registerBrowserCommands(program: Command): void {
  // Browser session download bridge (cookies remain in the browser).
  const browserConnector = program
    .command("browser")
    .description("Save to a library using the signed-in Edge/Chrome connector");
  for (const action of ["status", "pair"] as const) {
    browserConnector.command(action).action(async () => {
      await ensureDaemon();
      const result = await daemonFetch(
        `/api/browser-connector/${action === "pair" ? "pairing" : "status"}`,
        action === "pair" ? { method: "POST" } : {},
      );
      out(JSON.stringify(result, null, 2));
    });
  }
  browserConnector
    .command("save <url>")
    .alias("download")
    .description("Retrieve a paper through the browser and save it to the library")
    .option("--doi <doi>")
    .option("--title <title>")
    .option("--library <id>", "The library the paper goes to (required)")
    .action(async (url: string, opts: { doi?: string; title?: string; library?: string }) => {
      const libraryId = requireLibrary(opts.library, "the paper goes to");
      await ensureDaemon();
      const job = await daemonFetch<{ id: string }>("/api/browser-connector/request", {
        method: "POST",
        body: {
          articleUrl: url,
          doi: opts.doi,
          title: opts.title,
          libraryId,
        },
      });
      setActiveCancel({ path: "/api/browser-connector/jobs", taskId: job.id });
      try {
        while (!globalAbort.signal.aborted) {
          const result = await daemonFetch<{ state: string; error?: string }>(`/api/browser-connector/jobs/${job.id}`);
          if (!["downloading", "ingesting"].includes(result.state)) {
            out(JSON.stringify(result, null, 2));
            if (result.state !== "done") process.exitCode = 1;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      } finally {
        setActiveCancel(undefined);
      }
    });
}
