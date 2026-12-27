/** `citemine query`: query history, one run's detail and its events. */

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
import { summarizeDrEvent } from "@/CLI/DrEvents";
import { out, B, X, G, R, Y, D, C } from "@/CLI/Output";

export function registerQueryCommands(program: Command): void {
  // ─── query ───

  const query = program.command("query").description("Query history");

  query
    .command("list")
    .option("-l, --library <id>", "Library ID")
    .action(async (opts: { library?: string }) => {
      await ensureDaemon();
      const libraryParam = opts.library != null ? `?libraryId=${opts.library}` : "";
      const list = await daemonFetch<
        Array<{
          id: string;
          question: string;
          searchMode: string;
          status: string;
          duration?: number;
          createdAt?: string;
        }>
      >(`/api/queries${libraryParam}`);

      out(`\n  ${B}Queries${X} (${list.length})\n`);
      if (list.length === 0) {
        out("  (none)\n");
        return;
      }
      for (const q of list) {
        const mode = q.searchMode.padEnd(14);
        const status =
          q.status === "done"
            ? `${G}${q.status}${X}`
            : q.status === "error"
              ? `${R}${q.status}${X}`
              : `${Y}${q.status}${X}`;
        const dur = q.duration != null ? `${q.duration.toFixed(1)}s` : "—";
        const date = q.createdAt != null ? q.createdAt.slice(0, 16) : "";
        out(`  ${D}${date}${X} ${mode} ${status.padEnd(20)} ${dur.padStart(6)}  ${q.question}`);
        out(`    ${D}${q.id}${X}`);
      }
      out("");
    });

  query
    .command("show")
    .argument("<queryId>")
    .action(async (queryId: string) => {
      await ensureDaemon();
      const result = await daemonFetch<{
        question: string;
        searchMode: string;
        status: string;
        answer?: string;
        timings?: Record<string, unknown>;
        contexts: Array<{
          id: string;
          rank: number;
          score: number;
          docTitle?: string;
          docAuthors?: string[];
          docYear?: number;
          docJournal?: string;
          docDoi?: string;
          pageNum?: number;
          objectType?: string;
          sourceText?: string;
        }>;
      }>(`/api/queries/${queryId}`);

      out(`\n  ${B}Query: ${result.question}${X}`);
      out(`  Mode: ${result.searchMode} | Status: ${result.status}`);
      if (result.timings != null) {
        out(
          `  Timings: ${Object.entries(result.timings)
            .map(([k, v]) => `${k}=${typeof v === "number" ? (v / 1000).toFixed(1) + "s" : v}`)
            .join(", ")}`,
        );
      }
      if (result.contexts.length > 0) {
        out(`\n  ${B}Evidence (${result.contexts.length}):${X}`);
        for (const ctx of result.contexts) {
          const authors =
            ctx.docAuthors != null && ctx.docAuthors.length > 0
              ? `${ctx.docAuthors[0]}${ctx.docAuthors.length > 1 ? " et al." : ""}`
              : "";
          const year = ctx.docYear != null ? `(${ctx.docYear})` : "";
          out(`    ${C}[${ctx.rank}]${X} ${ctx.id} score=${ctx.score}`);
          out(`      ${authors} ${year}. ${ctx.docTitle ?? "Untitled"}`);
          if (ctx.sourceText != null) {
            out(`      ${D}─── Evidence Text ───${X}`);
            out(`      ${ctx.sourceText}`);
          }
          out("");
        }
      }
      if (result.answer != null) {
        out(`\n  ${B}Answer:${X}\n`);
        out(result.answer);
      }
      out("");
    });

  query
    .command("events")
    .argument("<queryId>")
    .option("--after <seq>", "Events after sequence number")
    .action(async (queryId: string, opts: { after?: string }) => {
      await ensureDaemon();
      const afterParam = opts.after != null ? `?after=${opts.after}` : "";
      const events = await daemonFetch<Array<{ seq: number; eventType: string; data: string; createdAt?: string }>>(
        `/api/queries/${queryId}/events${afterParam}`,
      );

      if (events.length === 0) {
        out(`No DR events found for query: ${queryId}`);
        return;
      }
      out(`\n  ${B}DR Events for ${queryId}${X} (${events.length})\n`);
      for (const ev of events) {
        const ts = ev.createdAt != null ? ev.createdAt.slice(11, 19) : "??:??:??";
        const summary = summarizeDrEvent(ev.eventType, ev.data);
        const typeColor = ev.eventType.includes("error")
          ? R
          : ev.eventType.includes("done")
            ? G
            : ev.eventType.includes("tool")
              ? Y
              : C;
        out(`  ${D}[${ev.seq}] ${ts}${X}  ${typeColor}${ev.eventType}${X}  ${summary}`);
      }
      out("");
    });
}
