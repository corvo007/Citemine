/** `citemine zotero`: status, collections, import, sync and export. */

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
import { ensureDaemon, daemonFetch, daemonSSE } from "@/Lib/Server/DaemonClient";
import { globalAbort, setActiveCancel } from "@/CLI/Abort";
import { zoteroImportResultSchema, zoteroStatusSchema, zoteroSyncResultSchema } from "@/Types/Zotero";
import { out, G, X, R, B, D, requireLibrary, Y, C } from "@/CLI/Output";

export function registerZoteroCommands(program: Command): void {
  // ─── zotero ───

  const zotero = program.command("zotero").description("Zotero integration");

  zotero.command("status").action(async () => {
    await ensureDaemon();
    const result = zoteroStatusSchema.parse(await daemonFetch("/api/zotero", { body: { action: "status" } }));
    out(result.available ? `${G}Zotero is running${X}` : `${R}Zotero local API unavailable:${X} ${result.error}`);
  });

  zotero.command("collections").action(async () => {
    await ensureDaemon();
    const collections = await daemonFetch<Array<{ key: string; name: string; itemCount: number; parentKey?: string }>>(
      "/api/zotero",
      { body: { action: "collections" } },
    );
    if (collections.length === 0) {
      out("No collections found.");
      return;
    }
    out(`\n  ${B}Zotero Collections${X} (${collections.length})\n`);
    out(`  ${"Key".padEnd(12)} ${"Items".padStart(5)}  Name`);
    out("  " + "─".repeat(50));
    for (const c of collections) {
      const indent = c.parentKey != null ? "└ " : "";
      out(`  ${c.key.padEnd(12)} ${String(c.itemCount).padStart(5)}  ${indent}${c.name}`);
    }
    out(`\n  Use: ${D}citemine zotero import --collection <key>${X}`);
  });

  zotero
    .command("import")
    .option("--collection <key>", "Collection key")
    .option("-l, --library <id>", "Library ID")
    .action(async (opts: { collection?: string; library?: string }) => {
      const libraryId = requireLibrary(opts.library, "the Zotero items go to");
      await ensureDaemon();
      const t0 = Date.now();

      await daemonSSE(
        "/api/zotero",
        { action: "import", collectionKey: opts.collection, libraryId },
        {
          status: (data) => {
            const d = data as { taskId?: string };
            if (d.taskId != null) setActiveCancel({ taskId: d.taskId, path: "/api/zotero/tasks" });
          },
          progress: () => {},
          zotero_result: (data) => {
            const d = zoteroImportResultSchema.parse(data);
            const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
            out(`\n  ${B}Import Complete${X} (${elapsed}s)`);
            out(
              `  Imported: ${G}${d.imported}${X}  Already present: ${d.alreadyPresent}  No PDF: ${Y}${d.noPdf}${X}  Failed: ${d.failed > 0 ? R : ""}${d.failed}${X}  Total: ${d.total}`,
            );
            if (d.otherTypes > 0)
              out(`  ${D}${d.otherTypes} item(s) of other types (patents, web pages, notes) not imported${X}`);
          },
          done: () => {},
          error: (data) => {
            const d = data as { message?: string };
            out(`${R}Error:${X} ${d.message ?? JSON.stringify(d)}`);
          },
        },
        globalAbort.signal,
      );
      setActiveCancel(undefined);
      out("");
    });

  zotero
    .command("sync")
    .option("--collection <key>", "Collection key")
    .option("-l, --library <id>", "Library ID")
    .action(async (opts: { collection?: string; library?: string }) => {
      const libraryId = requireLibrary(opts.library, "kept in sync with Zotero");
      await ensureDaemon();

      await daemonSSE(
        "/api/zotero",
        { action: "sync", collectionKey: opts.collection, libraryId },
        {
          status: (data) => {
            const d = data as { taskId?: string };
            if (d.taskId != null) setActiveCancel({ taskId: d.taskId, path: "/api/zotero/tasks" });
          },
          progress: () => {},
          zotero_result: (data) => {
            const d = zoteroSyncResultSchema.parse(data);
            out(`\n  ${B}Sync Complete${X}`);
            out(
              `  Imported: ${G}${d.imported}${X}  Updated: ${C}${d.updated}${X}  Already present: ${d.alreadyPresent}  No PDF: ${Y}${d.noPdf}${X}  Failed: ${d.failed > 0 ? R : ""}${d.failed}${X}`,
            );
          },
          done: () => {},
          error: (data) => {
            const d = data as { message?: string };
            out(`${R}Error:${X} ${d.message ?? JSON.stringify(d)}`);
          },
        },
        globalAbort.signal,
      );
      setActiveCancel(undefined);
      out("");
    });

  zotero
    .command("export")
    .description("Create Zotero items (PDF linked) for CiteMine works via the Debug Bridge plugin")
    .option("--token <token>", "Override the saved Debug Bridge token (or CITEMINE_BBT_TOKEN)")
    .option("--ids <ids>", "Comma-separated work IDs to export")
    .option("--all", "Export every work in --library that has no Zotero item yet")
    .option("--collection <key>", "Zotero collection to file the items under")
    .option("-l, --library <id>", "Library to export from (required with --all; narrows --ids)")
    .action(async (opts: { token?: string; ids?: string; all?: boolean; collection?: string; library?: string }) => {
      const envToken = process.env["CITEMINE_BBT_TOKEN"]?.trim();
      const bbtToken = opts.token ?? (envToken != null && envToken.length > 0 ? envToken : undefined);
      const workIds = opts.ids
        ?.split(",")
        .map((s) => s.trim())
        .filter((s) => s !== "");
      if ((workIds == null || workIds.length === 0) && opts.all !== true) {
        out(`${R}Error:${X} pass --ids <id,id> or --all`);
        process.exitCode = 1;
        return;
      }
      const libraryId = opts.all === true ? requireLibrary(opts.library, "to export") : opts.library;
      await ensureDaemon();

      await daemonSSE(
        "/api/zotero",
        {
          action: "export",
          bbtToken,
          workIds: opts.all === true ? undefined : workIds,
          collectionKey: opts.collection,
          libraryId,
        },
        {
          status: (data) => {
            const d = data as { taskId?: string };
            if (d.taskId != null) setActiveCancel({ taskId: d.taskId, path: "/api/zotero/tasks" });
          },
          progress: () => {},
          zotero_result: (data) => {
            const d = data as {
              exported: number;
              matched: number;
              metadataOnly: number;
              skipped: number;
              failed: number;
              total: number;
            };
            out(`\n  ${B}Export Complete${X}`);
            out(
              `  Exported: ${G}${d.exported}${X}  Matched existing: ${C}${d.matched}${X}  Skipped: ${Y}${d.skipped}${X}  Failed: ${d.failed > 0 ? R : ""}${d.failed}${X}  Total: ${d.total}`,
            );
            if (d.metadataOnly > 0) out(`  ${D}${d.metadataOnly} without a local PDF (metadata + URL only)${X}`);
          },
          done: () => {},
          error: (data) => {
            const d = data as { message?: string };
            out(`${R}Error:${X} ${d.message ?? JSON.stringify(d)}`);
          },
        },
        globalAbort.signal,
      );
      setActiveCancel(undefined);
      out("");
    });
}
