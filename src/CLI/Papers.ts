/** `citemine papers`: list, show, upload, remove and stats. */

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
import { ensureDaemon, daemonFetch, daemonUploadSSE } from "@/Lib/Server/DaemonClient";
import { daemonListPapers } from "@/Lib/Server/DaemonClient";
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { uploadResultEventSchema, type RemovePaperResponse } from "@/Types/Api";
import { globalAbort, setActiveCancel } from "@/CLI/Abort";
import { out, B, X, D, G, R, requireLibrary, die, Y } from "@/CLI/Output";

export function registerPapersCommands(program: Command): void {
  // ─── papers ───

  const papers = program.command("papers").description("Paper management");

  papers
    .command("list")
    .option("-l, --library <id>", "Library ID")
    .action(async (opts: { library?: string }) => {
      await ensureDaemon();
      const libraryId = opts.library;
      const paperList = await daemonListPapers(libraryId, globalAbort.signal);

      out(`\n  ${B}Papers in ${libraryId ?? "all libraries"}${X} (${paperList.length})\n`);
      if (paperList.length === 0) {
        out("  (empty)\n");
        return;
      }
      for (const p of paperList) {
        const year = p.year != null ? `(${p.year})` : "";
        const doi = p.doi != null ? ` ${D}doi:${p.doi}${X}` : "";
        const emb = p.fullTextAvailable ? `${G}●${X}` : `${R}○${X}`;
        out(`  ${emb} ${D}${p.paperId}${X}  ${p.title ?? "Untitled"} ${year}${doi}`);
        out(`    ${D}${p.journal ?? ""}${X}`);
      }
      out(`\n  ${G}●${X} article body available  ${R}○${X} abstract-only\n`);
    });

  papers
    .command("show")
    .argument("<paperId>")
    .option("-l, --library <id>", "Library ID")
    .action(async (paperId: string, opts: { library?: string }) => {
      await ensureDaemon();
      const libraryParam = opts.library != null ? `?libraryId=${opts.library}` : "";
      const p = await daemonFetch<{
        title?: string;
        paperId: string;
        authors: string[];
        journal?: string;
        year?: number;
        doi?: string;
        impactFactor?: number;
        quartile?: string;
        citationCount?: number;
        fullTextAvailable: boolean;
        abstract?: string;
      }>(`/api/papers/${paperId}${libraryParam}`);

      out(`\n  ${B}${p.title}${X}`);
      out(`  ${D}ID: ${p.paperId}${X}`);
      if (p.authors.length > 0) out(`  Authors: ${p.authors.join(", ")}`);
      if (p.journal != null) out(`  Journal: ${p.journal}`);
      if (p.year != null) out(`  Year: ${p.year}`);
      if (p.doi != null) out(`  DOI: ${p.doi}`);
      if (p.impactFactor != null) out(`  IF: ${p.impactFactor}  Quartile: ${p.quartile ?? "?"}`);
      if (p.citationCount != null) out(`  Citations: ${p.citationCount}`);
      out(`  Full text: ${p.fullTextAvailable ? `${G}yes${X}` : `${R}no${X}`}`);
      if (p.abstract != null) {
        out(`\n  ${B}Abstract:${X}`);
        out(`  ${p.abstract}`);
      }
      out("");
    });

  papers
    .command("upload")
    .argument("<files...>")
    .option("-l, --library <id>", "Library ID")
    .action(async (files: string[], opts: { library?: string }) => {
      const libraryId = requireLibrary(opts.library, "the papers go to");
      await ensureDaemon();

      const formData = new FormData();
      formData.append("libraryId", libraryId);
      for (const f of files) {
        const absPath = resolve(f);
        if (!existsSync(absPath)) die(`File not found: ${absPath}`);
        const buf = readFileSync(absPath);
        formData.append("file", new Blob([buf], { type: "application/pdf" }), basename(absPath));
      }

      let ingested = 0;
      let failed = 0;
      const t0 = Date.now();

      await daemonUploadSSE(
        "/api/papers/upload",
        formData,
        {
          status: (data) => {
            const d = data as { taskId?: string };
            if (d.taskId != null) setActiveCancel({ taskId: d.taskId, path: "/api/papers/tasks" });
          },
          progress: () => {},
          upload_result: (data) => {
            const d = uploadResultEventSchema.parse(data);
            ingested = d.ingested;
            failed = d.failed;
            const dup = d.duplicates;
            const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
            out(`\n  ${B}Upload Complete${X} (${elapsed}s)`);
            out(
              `  Ingested: ${G}${ingested}${X}  Duplicates: ${Y}${dup}${X}  Failed: ${failed > 0 ? R : ""}${failed}${X}`,
            );
            if ((d.abstractOnly ?? 0) > 0)
              out(`  Abstract-only: ${Y}${d.abstractOnly}${X} (metadata retained; no article body indexed)`);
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

  papers
    .command("remove")
    .argument("<paperId>")
    .option("-l, --library <id>", "Library ID")
    .action(async (paperId: string, opts: { library?: string }) => {
      const libraryId = requireLibrary(opts.library, "to remove the paper from");
      await ensureDaemon();
      const removed = await daemonFetch<RemovePaperResponse>("/api/papers/remove", { body: { paperId, libraryId } });
      out(`${G}Removed:${X} ${paperId}`);
      if (removed.libraryIds.length === 0)
        out("It is now in no library: CiteMine deletes it, with its PDF and indexed text, the next time it starts.");
    });

  papers
    .command("stats")
    .option("-l, --library <id>", "Library ID")
    .action(async (opts: { library?: string }) => {
      await ensureDaemon();
      const libraryId = opts.library;
      const { overview, sources } = await daemonFetch<{
        overview: { totalPapers: number; fullText: number; byYear?: Record<string, number> };
        sources: Array<{ mode: string | null; count: number }>;
      }>(`/api/papers/stats${libraryId != null ? `?libraryId=${libraryId}` : ""}`);

      out(`\n  ${B}Papers in ${libraryId ?? "all libraries"}${X}`);
      out(`  Total: ${overview.totalPapers} (${overview.fullText} with article body)`);
      if (sources.length > 0) {
        out(`  Sources: ${sources.map((s) => `${s.mode ?? "unknown"}(${s.count})`).join(", ")}`);
      }
      out("");
    });
}
