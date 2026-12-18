/** `citemine search`: a quick search streamed to the terminal. */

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
import { ensureDaemon, daemonSSE } from "@/Lib/Server/DaemonClient";
import { globalAbort, setActiveCancel } from "@/CLI/Abort";
import { evidenceRationaleEventSchema, evidenceRationaleNoticeSchema } from "@/Types/EvidenceRationale";
import { die, out, C, X, G, D, Y, R } from "@/CLI/Output";

export function registerSearchCommands(program: Command): void {
  // ─── search ───

  program
    .command("search")
    .description("Quick search")
    .argument("<question>")
    .option("-m, --mode <mode>", "Search mode: local|online|hybrid", "hybrid")
    .option("-l, --library <id>", "Search only this library (online papers go there too); default: every library")
    .option("--ingest-library <id>", "Where an online/hybrid search over every library adds the papers it fetches")
    .option("--list", "List-only mode (no answer generation)")
    .option("--fresh", "Skip dedup — re-acquire even if papers already exist (benchmarking)")
    .option("--trace", "Enable pipeline tracing (writes to data/traces/)")
    .action(
      async (
        question: string,
        opts: {
          mode: string;
          library?: string;
          ingestLibrary?: string;
          list?: boolean;
          fresh?: boolean;
          trace?: boolean;
        },
      ) => {
        if (!["local", "online", "hybrid"].includes(opts.mode)) die(`Invalid mode: "${opts.mode}"`);
        if (opts.fresh === true && opts.mode === "local") {
          process.stderr.write("Warning: --fresh has no effect in local mode (no acquisition pipeline)\n");
        }
        if (opts.mode !== "local" && opts.library == null && opts.ingestLibrary == null) {
          die(
            "An online/hybrid search over every library needs --ingest-library <id> (or --library <id> to search one)",
          );
        }
        await ensureDaemon(undefined, opts.trace);

        out(`${C}Q:${X} ${question}\n`);
        const t0 = Date.now();
        let evidenceCount = 0;
        let answerLen = 0;

        await daemonSSE(
          "/api/queries",
          {
            question,
            searchMode: opts.mode,
            libraryId: opts.library,
            ingestLibraryId: opts.library == null ? opts.ingestLibrary : undefined,
            listOnly: opts.list,
            fresh: opts.fresh,
          },
          {
            status: (data) => {
              const d = data as { queryId?: string };
              if (d.queryId != null) setActiveCancel({ taskId: d.queryId, path: "/api/queries" });
            },
            evidence: (data) => {
              evidenceCount++;
              const d = data as {
                contextId?: string;
                docTitle?: string;
                docYear?: number;
                docJournal?: string;
                rerankScore?: number | null;
                rrfScore?: number | null;
                strategy?: string;
                fullTextAvailable?: boolean;
                sourceQuality?: number;
                citationCount?: number;
                summary?: string;
              };
              const ft = d.fullTextAvailable === true ? `${G}FT${X}` : `${D}AB${X}`;
              const rerank = d.rerankScore != null ? d.rerankScore.toFixed(3) : "-";
              const rrf = d.rrfScore != null ? d.rrfScore.toFixed(4) : "-";
              const cid = d.contextId != null ? `${D}[${d.contextId}]${X}` : "";
              const year = d.docYear != null ? `(${d.docYear})` : "";
              const journal = d.docJournal != null ? ` ${D}${d.docJournal}${X}` : "";
              out(`  ${C}[${evidenceCount}]${X} ${ft} ${d.docTitle ?? ""}${year}${journal} ${cid}`);
              out(`    ${D}rerank=${rerank} rrf=${rrf} strategy=${d.strategy ?? "-"}${X}`);
              if (d.summary != null) {
                const body = d.summary.includes("> ") ? d.summary.slice(d.summary.lastIndexOf("> ") + 2) : d.summary;
                out(`    ${D}${body.replaceAll("\n", "\n    ")}${X}`);
              }
            },
            // --list: a passage's specific contribution to the question, under its context id.
            evidence_rationale: (data) => {
              for (const { contextId, rationale } of evidenceRationaleEventSchema.parse(data).items) {
                const text = rationale.explanation ?? rationale.quote;
                if (text == null) continue;
                const aspects = rationale.aspects.length > 0 ? `${rationale.aspects.join(" · ")}: ` : "";
                const header =
                  rationale.explanation == null && rationale.quoteHeader != null ? `${rationale.quoteHeader} ` : "";
                out(`  ${D}[${contextId}]${X} ${aspects}${header}${text.replaceAll("\n", " ")}`);
              }
            },
            // Explanations skipped (no judge model) or partly failed.
            evidence_rationale_notice: (data) => {
              const notice = evidenceRationaleNoticeSchema.parse(data);
              const hint =
                notice.code === "evidence_rationale_unavailable"
                  ? " — choose one with 'citemine settings set llm judge <model id>'"
                  : notice.code === "evidence_rationale_failed" && notice.error != null
                    ? `: ${notice.error}`
                    : "";
              out(`${Y}Note:${X} ${notice.message}${hint}`);
            },
            answer_delta: (data) => {
              const d = data as { text: string };
              process.stdout.write(d.text);
              answerLen += d.text.length;
            },
            answer: () => {
              process.stdout.write("\n");
            },
            error: (data) => {
              const d = data as { message?: string };
              out(`${R}Error:${X} ${d.message ?? JSON.stringify(d)}`);
            },
            done: () => {},
          },
          globalAbort.signal,
        );
        setActiveCancel(undefined);

        const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
        out(`\n${D}── ${evidenceCount} evidence | ${answerLen} chars | ${elapsed}s ──${X}\n`);
      },
    );
}
