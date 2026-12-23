/** `citemine library`: list, create, rename, delete and stats. */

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
import { out, B, X, D, G, die } from "@/CLI/Output";

export function registerLibraryCommands(program: Command): void {
  // ─── library ───

  const lib = program.command("library").description("Library management");

  lib
    .command("list")
    .option("-a, --all", "Also list the paper sets Deep Research runs collect")
    .action(async (opts: { all?: boolean }) => {
      await ensureDaemon();
      const { libraries: all } = await daemonFetch<{
        libraries: Array<{ id: string; displayName?: string; origin: "user" | "deep_research"; paperCount: number }>;
      }>("/api/libraries", { body: { action: "list" } });
      const libraries = opts.all === true ? all : all.filter((l) => l.origin !== "deep_research");

      out(`\n  ${B}Libraries${X} (${libraries.length})\n`);
      out(`  ${"ID".padEnd(24)} ${"Name".padEnd(30)} Papers`);
      out("  " + "─".repeat(68));
      for (const l of libraries) {
        out(`  ${l.id.padEnd(24)} ${(l.displayName ?? "").padEnd(30)} ${String(l.paperCount).padStart(6)}`);
      }
      const runs = all.length - libraries.length;
      if (runs > 0) out(`\n  ${D}${runs} Deep Research run collections not listed (--all to list them)${X}`);
      out("");
    });

  lib
    .command("create")
    .argument("<name>")
    .argument("[description]")
    .action(async (name: string, desc?: string) => {
      await ensureDaemon();
      const created = await daemonFetch<{ id: string }>("/api/libraries", {
        body: { action: "create", displayName: name, description: desc },
      });
      out(`${G}Created:${X} "${name}" (${created.id})`);
    });

  // Kept only to explain its removal to scripts that still call it.
  lib
    .command("switch", { hidden: true })
    .argument("<id>")
    .action(() =>
      die("There is no current library any more: reads span every library, and each write takes --library <id>"),
    );

  lib
    .command("delete")
    .argument("<id>")
    .action(async (id: string) => {
      await ensureDaemon();
      await daemonFetch("/api/libraries", { body: { action: "delete", id } });
      out(`${G}Deleted:${X} ${id}`);
    });

  lib
    .command("rename")
    .argument("<id>")
    .argument("<newName>")
    .action(async (id: string, newName: string) => {
      await ensureDaemon();
      await daemonFetch("/api/libraries", { body: { action: "rename", id, displayName: newName } });
      out(`${G}Renamed:${X} ${id} → "${newName}"`);
    });

  lib
    .command("stats")
    .option("-l, --library <id>", "Library ID")
    .action(async (opts: { library?: string }) => {
      await ensureDaemon();
      const libraryId = opts.library;
      const libraryParam = libraryId != null ? `?libraryId=${libraryId}` : "";
      const { overview, sources } = await daemonFetch<{
        overview: { totalPapers: number; fullText: number; byYear?: Record<string, number> };
        sources: Array<{ mode: string | null; count: number }>;
      }>(`/api/papers/stats${libraryParam}`);

      out(`\n  ${B}Library: ${libraryId ?? "all libraries"}${X}`);
      out(`  Papers: ${overview.totalPapers} (${overview.fullText} with article body)`);
      if (overview.byYear != null && Object.keys(overview.byYear).length > 0) {
        const years = Object.entries(overview.byYear).sort((a, b) => a[0].localeCompare(b[0]));
        out(`  Years: ${years.map(([y, n]) => `${y}(${n})`).join(" ")}`);
      }
      if (sources.length > 0) {
        out(`  Sources: ${sources.map((s) => `${s.mode ?? "unknown"}(${s.count})`).join(", ")}`);
      }
      out("");
    });
}
