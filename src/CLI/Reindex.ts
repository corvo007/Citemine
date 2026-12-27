/** `citemine reindex`: re-embed all text after an embedding model change, with status and cancel. */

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
import { ensureDaemon, daemonFetch, daemonGetSSE, daemonSSE } from "@/Lib/Server/DaemonClient";
import { globalAbort, setActiveCancel } from "@/CLI/Abort";
import { out, Y, X, C, D, G, R } from "@/CLI/Output";

export function registerReindexCommands(program: Command): void {
  // ─── reindex ───

  program
    .command("reindex")
    .description("Re-embed all text after embedding model change")
    .option("--status", "Show reindex progress (if running)")
    .option("--cancel", "Cancel a running reindex")
    .action(async (opts: { status?: boolean; cancel?: boolean }) => {
      await ensureDaemon();

      if (opts.cancel === true) {
        try {
          await daemonFetch("/api/reindex/tasks/reindex/cancel", { method: "POST" });
          out(`${Y}Reindex cancelled.${X} Checkpoint preserved — run \`citemine reindex\` to resume.`);
        } catch {
          out("No reindex task running.");
        }
        return;
      }

      if (opts.status === true) {
        try {
          out(`${C}Reindex in progress — streaming updates (Ctrl+C to detach):${X}\n`);
          await daemonGetSSE(
            "/api/reindex/tasks/reindex/stream",
            {
              progress: (data) => {
                const d = data as { processed?: number; total?: number; speed?: string; eta?: string };
                process.stdout.write(
                  `\r  ${C}Progress:${X} ${d.processed ?? 0}/${d.total ?? "?"} | ${d.speed ?? "-"} | ETA: ${d.eta ?? "-"}    `,
                );
              },
              status: (data) => {
                const d = data as { step?: string; detail?: string };
                out(`  ${D}[${d.step}]${X} ${d.detail ?? ""}`);
              },
              reindex_result: (data) => {
                const d = data as { processed?: number; failed?: number; duration?: string };
                process.stdout.write("\n");
                out(
                  `\n${G}Reindex complete!${X} ${d.processed ?? 0} chunks, ${d.failed ?? 0} failed, ${d.duration ?? "-"}`,
                );
              },
              done: () => {},
            },
            globalAbort.signal,
          );
        } catch {
          out("No reindex task running.");
        }
        return;
      }

      // Start reindex
      out(`${C}Starting reindex...${X}\n`);
      const t0 = Date.now();
      setActiveCancel({ taskId: "reindex", path: "/api/reindex/tasks" });

      try {
        await daemonSSE(
          "/api/reindex",
          {},
          {
            status: (data) => {
              const d = data as { step?: string; detail?: string };
              out(`  ${D}[${d.step}]${X} ${d.detail ?? ""}`);
            },
            progress: (data) => {
              const d = data as { processed?: number; failed?: number; total?: number; speed?: string; eta?: string };
              const failStr = d.failed != null && d.failed > 0 ? ` ${R}(${d.failed} failed)${X}` : "";
              process.stdout.write(
                `\r  ${C}Progress:${X} ${d.processed ?? 0}/${d.total ?? "?"}${failStr} | ${d.speed ?? "-"} | ETA: ${d.eta ?? "-"}    `,
              );
            },
            reindex_result: (data) => {
              const d = data as { processed?: number; failed?: number; duration?: string };
              process.stdout.write("\n");
              out(
                `\n${G}Reindex complete!${X} ${d.processed ?? 0} chunks, ${d.failed ?? 0} failed, ${d.duration ?? "-"}`,
              );
            },
            error: (data) => {
              const d = data as { message?: string };
              out(`${R}Error:${X} ${d.message ?? JSON.stringify(d)}`);
            },
            done: () => {},
          },
          globalAbort.signal,
        );
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          out(`\n${Y}Cancelled.${X} Checkpoint preserved — run \`citemine reindex\` to resume.`);
        } else {
          throw err;
        }
      }

      setActiveCancel(undefined);
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      out(`${D}── ${elapsed}s ──${X}\n`);
    });
}
