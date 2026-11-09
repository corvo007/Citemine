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
import { ensureDaemon, daemonFetch, daemonGetSSE, daemonSSE, daemonUploadSSE, DaemonError } from "@/Lib/DaemonClient";
import { connectDaemon, daemonListPapers } from "@/Lib/DaemonClient";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { uploadResultEventSchema, type RemovePaperResponse } from "@/Types/Api";
import { registerDomainCommands } from "@/CLI/Domain";
import { summarizeDrEvent } from "@/CLI/DrEvents";
import { resolveDataDir } from "@/Lib/Paths";
import { CITEMINE_VERSION, citemineBuildId } from "@/Lib/Version";
import { describeStartupError } from "@/Lib/StartupError";
import {
  zoteroConfigSchema,
  zoteroImportResultSchema,
  zoteroStatusSchema,
  zoteroSyncResultSchema,
} from "@/Types/Zotero";
import { evidenceRationaleEventSchema, evidenceRationaleNoticeSchema } from "@/Types/EvidenceRationale";

// ─── ANSI colors ───

const C = "\x1b[36m"; // cyan
const G = "\x1b[32m"; // green
const Y = "\x1b[33m"; // yellow
const R = "\x1b[31m"; // red
const B = "\x1b[1m"; // bold
const D = "\x1b[2m"; // dim
const X = "\x1b[0m"; // reset

// ─── Output helpers ───

function out(text: string): void {
  process.stdout.write(text + "\n");
}

function die(msg: string): never {
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
}

// ─── Global abort ───

const globalAbort = new AbortController();
/** Track active background task so Ctrl+C can cancel it in the daemon */
let activeCancel: { taskId: string; path: string } | undefined;

process.on("SIGINT", () => {
  globalAbort.abort();
  if (activeCancel != null) {
    const { taskId, path } = activeCancel;
    daemonFetch(`${path}/${taskId}/cancel`, { method: "POST" }).catch(() => {});
    activeCancel = undefined;
  }
  setTimeout(() => process.exit(130), 2000).unref();
});

// ─── Utility ───

/**
 * A write names its library: there is no current library to fall back on (2026-10-31). Reads that
 * take --library limit themselves to it and otherwise span every library.
 */
function requireLibrary(library: string | undefined, what: string): string {
  if (library == null || library.trim().length === 0)
    die(`--library <id> is required: the library ${what} (citemine library list)`);
  return library.trim();
}

/** Parse a string value into appropriate JS type. */
function parseValue(v: string): unknown {
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null") return null;
  const n = Number(v);
  if (!isNaN(n) && v.trim().length > 0) return n;
  return v;
}

/** Deep-set a dot-path key: "a.b.c" → obj.a.b.c = value */
function deepSet(obj: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i] as string;
    if (cur[k] == null || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1] as string] = value;
}

// MCP mode (`--mcp` / `mcp`) is dispatched by src/Entry.ts before CLI loads.

// ══════════════════════════════════════════════════════════════
// PROGRAM
// ══════════════════════════════════════════════════════════════

const program = new Command();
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
        const { startServer } = await import("@/Lib/ServerStartup");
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
    try {
      await daemonFetch("/shutdown", { method: "POST", body: {} });
      out("Daemon stopped.");
    } catch {
      out("Daemon is not running.");
    }
  });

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
          if (d.taskId != null) activeCancel = { taskId: d.taskId, path: "/api/papers/tasks" };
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
    activeCancel = undefined;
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
        die("An online/hybrid search over every library needs --ingest-library <id> (or --library <id> to search one)");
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
            if (d.queryId != null) activeCancel = { taskId: d.queryId, path: "/api/queries" };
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
                : notice.error != null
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
      activeCancel = undefined;

      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      out(`\n${D}── ${evidenceCount} evidence | ${answerLen} chars | ${elapsed}s ──${X}\n`);
    },
  );

// ─── dr ───

const drCmd = program.command("dr").description("Deep Research");

// dr start <question> — launch in background, return taskId immediately
drCmd
  .command("start")
  .description("Start DR in background (returns taskId); it searches every library and collects its own")
  .argument("<question>")
  .action(async (question: string) => {
    await ensureDaemon();

    // POST to create query, capture taskId from first SSE event, then disconnect
    let taskId: string | undefined;
    const ac = new AbortController();

    await daemonSSE(
      "/api/queries",
      { question, searchMode: "deep_research" },
      {
        status: (data) => {
          const d = data as { queryId?: string };
          if (d.queryId != null) {
            taskId = d.queryId;
            ac.abort(); // got taskId, disconnect (task continues in daemon)
          }
        },
        done: () => {},
      },
      ac.signal,
    ).catch(() => {}); // AbortError expected

    if (taskId != null) {
      out(`${G}DR started:${X} ${taskId}`);
      out(`${D}Check progress: citemine dr status ${taskId}${X}`);
      out(`${D}Get result:     citemine dr result ${taskId}${X}`);
    } else {
      die("Failed to start Deep Research");
    }
  });

// dr status <taskId> — check progress
drCmd
  .command("status")
  .description("Check DR progress")
  .argument("<taskId>")
  .action(async (taskId: string) => {
    await ensureDaemon();
    const q = await daemonFetch<{
      status: string;
      question: string;
      searchMode: string;
      timings?: Record<string, number>;
    }>(`/api/queries/${taskId}`);

    const statusColor = q.status === "completed" || q.status === "done" ? G : q.status === "error" ? R : Y;
    out(`${B}Query:${X} ${q.question}`);
    out(`${B}Status:${X} ${statusColor}${q.status}${X}`);

    if (q.timings) {
      out(
        `${B}Timings:${X} ${Object.entries(q.timings)
          .map(([k, v]) => `${k}=${(v / 1000).toFixed(1)}s`)
          .join(", ")}`,
      );
    }

    // Show recent DR events (a query that is not a DR run has none)
    const events = await daemonFetch<Array<{ seq: number; eventType: string; data: string; createdAt?: string }>>(
      `/api/queries/${taskId}/events`,
    );
    const recent = events.slice(-5);
    if (recent.length > 0) {
      out(`\n${B}Recent events:${X}`);
      for (const ev of recent) {
        const ts = ev.createdAt?.slice(11, 19) ?? "";
        out(`  ${D}[${ev.seq}] ${ts}${X}  ${C}${ev.eventType}${X}  ${summarizeDrEvent(ev.eventType, ev.data)}`);
      }
    }
  });

// dr result <taskId> — get final report
drCmd
  .command("result")
  .description("Get DR result and save report")
  .argument("<taskId>")
  .option("-o, --output <path>", "Output file path")
  .action(async (taskId: string, opts: { output?: string }) => {
    await ensureDaemon();
    const q = await daemonFetch<{
      status: string;
      question: string;
      answer?: string;
    }>(`/api/queries/${taskId}`);

    if (q.status !== "completed" && q.status !== "done") {
      out(`${Y}DR is still ${q.status}. Check progress with: citemine dr status ${taskId}${X}`);
      return;
    }

    if (q.answer != null) {
      // Print answer
      out(q.answer);

      // Save to file
      const reportPath = opts.output ?? `${resolveDataDir()}/dr-report-${taskId}.md`;
      writeFileSync(reportPath, q.answer);
      out(`\n${G}Report saved:${X} ${reportPath}`);
    } else {
      out(`${Y}No answer found for query ${taskId}${X}`);
    }
  });

// dr <question> — foreground streaming (original behavior, default subcommand)
drCmd
  .command("run", { isDefault: true })
  .description("Run DR in foreground with streaming output")
  .argument("<question>")
  .option("-v, --verbose", "Show thinking/reasoning output")
  .action(async (question: string, opts: { verbose?: boolean }) => {
    await ensureDaemon();

    out(`${C}Q:${X} ${question}\n`);
    const t0 = Date.now();
    const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
    let answerLength = 0;
    let queryId: string | undefined;

    await daemonSSE(
      "/api/queries",
      { question, searchMode: "deep_research" },
      {
        status: (data) => {
          const d = data as { step: string; queryId?: string };
          if (d.queryId != null) {
            queryId = d.queryId;
            activeCancel = { taskId: d.queryId, path: "/api/queries" };
          }
        },
        dr_decomposed: (data) => {
          const d = data as { subQuestions: string[] };
          out(`${D}[${elapsed()}]${X} ${B}Decomposed (${d.subQuestions.length}):${X}`);
          for (const sq of d.subQuestions) {
            const text = typeof sq === "string" ? sq : (sq as { subQuestion: string }).subQuestion;
            out(`  ${C}→${X} ${text}`);
          }
        },
        dr_agent_start: (data) => {
          const d = data as { agentId: string; role?: string };
          out(`${D}[${elapsed()}]${X} ${d.agentId} started${d.role != null ? ` (${d.role})` : ""}`);
        },
        dr_agent_tool: (data) => {
          const d = data as { agentId: string; tool: string; summary?: string };
          out(`${D}[${elapsed()}]${X} ${d.agentId} ${d.tool}${d.summary != null ? `: ${d.summary}` : ""}`);
        },
        dr_agent_text: (data) => {
          if (opts.verbose !== true) return;
          const d = data as { text: string };
          process.stderr.write(d.text);
        },
        dr_agent_thinking: (data) => {
          if (opts.verbose !== true) return;
          const d = data as { text: string };
          process.stderr.write(d.text);
        },
        dr_agent_done: (data) => {
          const d = data as { agentId: string; stats?: Record<string, unknown> };
          const s = d.stats;
          if (s != null) {
            const steps = s.steps ?? "?";
            const tools = s.toolCalls ?? "?";
            const inTok = typeof s.totalInputTokens === "number" ? `${(s.totalInputTokens / 1000).toFixed(1)}K` : "?";
            const outTok =
              typeof s.totalOutputTokens === "number" ? `${(s.totalOutputTokens / 1000).toFixed(1)}K` : "?";
            const dur = typeof s.totalDurationMs === "number" ? `${(s.totalDurationMs / 1000).toFixed(1)}s` : "?";
            const cached =
              typeof s.cachedInputTokens === "number" && s.cachedInputTokens > 0
                ? ` cache=${((s.cachedInputTokens / (s.totalInputTokens as number)) * 100).toFixed(0)}%`
                : "";
            const cost = typeof s.estimatedCost === "number" ? ` ~$${(s.estimatedCost as number).toFixed(4)}` : "";
            out(
              `${D}[${elapsed()}]${X} ${d.agentId} done ${steps} steps, ${tools} tools, ${inTok}+${outTok}, ${dur}${cached}${cost}`,
            );
          } else {
            out(`${D}[${elapsed()}]${X} ${d.agentId} done`);
          }
        },
        dr_evaluation: (data) => {
          const d = data as { sufficient?: boolean; gaps?: unknown[] };
          out(
            `${D}[${elapsed()}]${X} Evaluation: ${d.sufficient === true ? "sufficient" : "insufficient"}${d.gaps != null ? ` (${d.gaps.length} gaps)` : ""}`,
          );
        },
        dr_ask_user: (data) => {
          const d = data as { interactionId: string; header?: string; question: string; options?: string[] };
          out(`${D}[${elapsed()}]${X} ${Y}ask_user: ${d.question}${X} → auto-proceeding with default`);
          if (queryId != null) {
            daemonFetch(`/api/queries/${queryId}/respond`, {
              body: {
                interactionId: d.interactionId,
                response: { selectedOptions: d.options?.slice(0, 1) ?? [], freeText: "" },
              },
            }).catch(() => {});
          }
        },
        dr_role_handoff: (data) => {
          const d = data as { from: string; to: string; round?: number };
          out(`${D}[${elapsed()}]${X} ${d.from} → ${d.to}${d.round != null ? ` (round ${d.round})` : ""}`);
        },
        dr_writing_outline: (data) => {
          const d = data as { sections: Array<{ title: string }> };
          out(`${D}[${elapsed()}]${X} ${G}Outline: ${d.sections.length} sections${X}`);
          for (const s of d.sections) out(`  ${C}→${X} ${s.title}`);
        },
        dr_writing_section: (data) => {
          const d = data as { title: string };
          out(`${D}[${elapsed()}]${X} Writing: ${d.title}`);
        },
        dr_evidence_audit: (data) => {
          const d = data as { coverageRatio: number; citedPapers: number; totalPapers: number };
          out(
            `${D}[${elapsed()}]${X} Audit: ${d.citedPapers}/${d.totalPapers} papers (${(d.coverageRatio * 100).toFixed(0)}%)`,
          );
        },
        dr_progress: (data) => {
          const d = data as { phase?: string; round?: number };
          out(`${D}[${elapsed()}]${X} ${d.phase ?? ""}${d.round != null ? ` round=${d.round}` : ""}`);
        },
        answer_delta: (data) => {
          const d = data as { text: string };
          process.stdout.write(d.text);
          answerLength += d.text.length;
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
    activeCancel = undefined;

    out(`\n${B}══════════════════════════════════════════════════════${X}`);
    out(`  ${B}Deep Research Complete — ${elapsed()}${X}`);
    out(`  Answer: ${answerLength} chars`);
    out(`${B}══════════════════════════════════════════════════════${X}\n`);

    if (queryId != null) {
      try {
        const q = await daemonFetch<{ answer?: string }>(`/api/queries/${queryId}`);
        if (q.answer != null) {
          const reportPath = `${resolveDataDir()}/dr-cli-report-${Date.now()}.md`;
          writeFileSync(reportPath, q.answer);
          out(`  Report saved: ${reportPath}\n`);
        }
      } catch {
        /* query may not exist yet */
      }
    }
  });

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
          if (d.taskId != null) activeCancel = { taskId: d.taskId, path: "/api/zotero/tasks" };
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
    activeCancel = undefined;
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
          if (d.taskId != null) activeCancel = { taskId: d.taskId, path: "/api/zotero/tasks" };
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
    activeCancel = undefined;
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
          if (d.taskId != null) activeCancel = { taskId: d.taskId, path: "/api/zotero/tasks" };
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
    activeCancel = undefined;
    out("");
  });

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
    activeCancel = { taskId: "reindex", path: "/api/reindex/tasks" };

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

    activeCancel = undefined;
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    out(`${D}── ${elapsed}s ──${X}\n`);
  });

// ─── settings ───

const settings = program.command("settings").description("Settings management");

const WRITABLE_SECTIONS = [
  "zotero",
  "providers",
  "embedding",
  "reranker",
  "search",
  "retrieval",
  "ingestion",
  "llm",
  "deepResearch",
  "onlineSearch",
  "contactEmail",
] as const;
const SETTINGS_SECTIONS = WRITABLE_SECTIONS;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * Maps a CLI section name to the API endpoint that accepts its body.
 * `onlineSearch` and `contactEmail` are sub-views that share the `search`
 * endpoint (see Routes/Settings.ts).
 */
const SECTION_TO_API: Record<SettingsSection, string> = {
  zotero: "zotero",
  providers: "providers",
  embedding: "embedding",
  reranker: "reranker",
  search: "search",
  retrieval: "retrieval",
  ingestion: "ingestion",
  llm: "llm",
  deepResearch: "deepResearch",
  onlineSearch: "search",
  contactEmail: "search",
};

function getSettingsSection(s: Record<string, unknown>, section: SettingsSection): unknown {
  switch (section) {
    case "zotero":
      return s.zotero;
    case "providers":
      return s.llmProviders;
    case "embedding":
      return s.embedding;
    case "reranker":
      return s.reranker;
    case "search":
      return {
        searchProviders: (s.onlineSearch as Record<string, unknown>)?.searchProviders,
        pdfSourceProviders: (s.onlineSearch as Record<string, unknown>)?.pdfSourceProviders,
        downloadProviders: (s.onlineSearch as Record<string, unknown>)?.downloadProviders,
        fullTextProviders: (s.onlineSearch as Record<string, unknown>)?.fullTextProviders,
        fullText: (s.onlineSearch as Record<string, unknown>)?.fullText,
        referenceProviders: (s.onlineSearch as Record<string, unknown>)?.referenceProviders,
        journalQuality: s.journalQuality,
      };
    case "retrieval": {
      const ret = s.retrieval as Record<string, unknown>;
      const { ftsWeight, annWeight, rrfK, maxCandidates, minRerankScore, answerPassages, judgeConcurrency } = ret;
      return {
        retrieval: { ftsWeight, annWeight, rrfK, maxCandidates, minRerankScore, answerPassages, judgeConcurrency },
      };
    }
    case "ingestion": {
      const ret = s.retrieval as Record<string, unknown>;
      return { ocr: s.ocr, minArticleWords: ret.minArticleWords, skipImages: ret.skipImages };
    }
    case "llm":
      return s.llmRoleAssignments;
    case "deepResearch":
      return s.deepResearch;
    case "onlineSearch":
      return s.onlineSearch;
    case "contactEmail":
      return s.contactEmail ?? "";
    default: {
      const _exhaustive: never = section;
      return _exhaustive;
    }
  }
}

settings
  .command("show")
  .option("--json", "Output raw JSON instead of formatted view")
  .action(async (opts: { json?: boolean }) => {
    await ensureDaemon();
    const s = await daemonFetch<Record<string, unknown>>("/api/settings");

    if (opts.json === true) {
      out(JSON.stringify(s, null, 2));
      return;
    }

    const mask = (key?: string) =>
      key != null && key.length > 0 ? `${key.slice(0, 6)}...${key.slice(-4)}` : `${R}not set${X}`;
    const icon = (ok: boolean) => (ok ? `${G}✓${X}` : `${R}✗${X}`);
    const providers = s.llmProviders as Array<Record<string, unknown>>;
    const emb = s.embedding as Record<string, unknown>;
    const rr = s.reranker as Record<string, unknown>;
    const ocr = s.ocr as Record<string, unknown>;
    const ret = s.retrieval as Record<string, unknown>;
    const os = s.onlineSearch as Record<string, unknown>;
    const jq = s.journalQuality as Record<string, unknown>;
    const llm = s.llm as Record<string, Record<string, unknown>>;
    const dr = (llm.deepResearch ?? {}) as Record<string, Record<string, unknown>>;

    out(`\n${B}═══ Configuration ═══${X}\n`);

    // Contact email
    out(
      `${B}Contact Email:${X} ${(s.contactEmail as string) || `${R}(not set — CrossRef/OpenAlex use default rate limits)${X}`}\n`,
    );

    // LLM Providers
    const zoteroConfig = zoteroConfigSchema.parse(s.zotero);
    out(`${B}Zotero:${X} ${zoteroConfig.baseUrl}  timeout=${zoteroConfig.timeoutMs}ms`);
    out(
      `  Debug Bridge token: ${zoteroConfig.bbtToken.length > 0 ? "configured" : "not set"}  path mappings=${zoteroConfig.pathMappings.length}\n`,
    );

    out(`${B}LLM Providers:${X}`);
    for (const p of providers) {
      const hasKey = (p.apiKey as string)?.length > 0;
      const enabled = p.enabled !== false;
      const status = enabled && hasKey ? `${G}✓${X}` : !hasKey ? `${R}✗${X}` : `${Y}○${X}`;
      const reason = !hasKey
        ? `${R}[no apiKey]${X}`
        : !enabled
          ? `${Y}[disabled]${X}`
          : `[key: ${mask(p.apiKey as string)}]`;
      out(`  ${status} ${(p.name as string).padEnd(20)} ${D}${p.apiHost}${X}  ${reason}`);
      const models = p.models as Array<Record<string, unknown>>;
      for (const m of models) {
        out(`    ${D}${m.model}  maxTokens=${m.maxTokens ?? "not set"}  temp=${m.temperature ?? "not set"}${X}`);
      }
    }

    // LLM Role assignments
    out(`\n${B}LLM Role Assignments:${X}`);
    const roles = [
      ["planner", llm.planner],
      ["answer", llm.answer],
      ["judge", llm.judge],
      ["summarizer", llm.summarizer],
      ["dr:coordinator", dr.coordinator],
      ["dr:researcher", dr.researcher],
      ["dr:evaluator", dr.evaluator],
      ["dr:writer", dr.writer],
    ] as Array<[string, Record<string, unknown> | undefined]>;
    // A role with no model shows as such: nothing falls back to another role's model.
    for (const [role, cfg] of roles) {
      if (cfg == null || cfg.baseUrl === "") out(`  ${role.padEnd(18)} → ${Y}not configured${X}`);
      else out(`  ${role.padEnd(18)} → ${cfg.model}  ${D}@ ${cfg.baseUrl}${X}`);
    }

    // Embedding
    out(`\n${B}Embedding:${X}`);
    out(
      `  ${icon((emb.apiKey as string)?.length > 0)} ${emb.model}  dims=${emb.dimensions}  maxChars=${emb.maxInputChars}  timeout=${emb.timeoutMs}ms`,
    );
    out(
      `    ${D}${emb.baseUrl}  [key: ${mask(emb.apiKey as string)}]  concurrency=${emb.concurrency ?? "default"}${X}`,
    );

    // Reranker
    out(`\n${B}Reranker:${X}`);
    out(
      `  ${icon((rr.apiKey as string)?.length > 0)} ${rr.model}  topN=${rr.topN}  maxChars=${rr.maxInputChars}  timeout=${rr.timeoutMs}ms`,
    );
    out(`    ${D}${rr.baseUrl}  [key: ${mask(rr.apiKey as string)}]${X}`);

    // Retrieval
    out(`\n${B}Retrieval:${X}`);
    out(
      `  ftsWeight=${ret.ftsWeight}  annWeight=${ret.annWeight}  rrfK=${ret.rrfK}  maxCandidates=${ret.maxCandidates}  skipImages=${ret.skipImages}`,
    );

    // Online Search
    out(`\n${B}Online Search:${X}`);
    out(
      `  maxResults=${os.maxResults}  targetIngested=${os.targetIngested}  topCandidates=${os.topCandidates}  s2Recommendations=${String(os.s2Recommendations)}`,
    );
    out(
      `  concurrency=${os.initialConcurrency}-${os.maxConcurrency}  stallThreshold=${os.stallThresholdMs}ms  overFetch=${os.overFetchMultiplier}x`,
    );

    // Search providers
    const searchProviders = os.searchProviders as Array<Record<string, unknown>>;
    out(`\n  ${B}Search Providers:${X}`);
    for (const sp of searchProviders) {
      const on = sp.enabled !== false;
      const key = sp.apiKey as string | undefined;
      const keyInfo = key != null ? ` [key: ${mask(key)}]` : "";
      out(`    ${icon(on)} ${(sp.provider as string).padEnd(25)} timeout=${sp.timeoutMs}ms${keyInfo}`);
    }

    // PDF sources
    const pdfSources = os.pdfSourceProviders as Array<Record<string, unknown>>;
    out(`\n  ${B}PDF Sources:${X}`);
    for (const ps of pdfSources) {
      const on = ps.enabled !== false;
      let detail = `timeout=${ps.timeoutMs}ms`;
      if (ps.mirror != null) detail += `  mirror=${ps.mirror}`;
      if (ps.email != null) detail += `  email=${ps.email}`;
      if (ps.token != null) detail += `  [token: ${mask(ps.token as string)}]`;
      out(`    ${icon(on)} ${(ps.provider as string).padEnd(15)} ${detail}`);
    }

    // Download providers
    const dlProviders = os.downloadProviders as Array<Record<string, unknown>>;
    out(`\n  ${B}Download:${X}`);
    for (const dp of dlProviders) {
      out(`    ${icon(dp.enabled !== false)} ${(dp.provider as string).padEnd(15)} timeout=${dp.timeoutMs}ms`);
    }

    // Full-text providers
    const ftProviders = os.fullTextProviders as Array<Record<string, unknown>>;
    const ftGlobal = os.fullText as Record<string, unknown>;
    out(
      `\n  ${B}Full-text:${X} ${ftGlobal.enabled === true ? "enabled" : `${R}disabled${X}`}  fallbackToPdf=${String(ftGlobal.fallbackToPdf)}`,
    );
    for (const ft of ftProviders) {
      const on = ft.enabled !== false;
      let detail = `timeout=${ft.timeoutMs}ms`;
      if (ft.apiKey != null) detail += `  [key: ${mask(ft.apiKey as string)}]`;
      if (ft.insttoken != null) detail += `  [insttoken: ${mask(ft.insttoken as string)}]`;
      out(`    ${icon(on)} ${(ft.provider as string).padEnd(15)} ${detail}`);
    }

    // Reference providers, tried in order
    const refProviders = (os.referenceProviders ?? []) as Array<Record<string, unknown>>;
    out(`\n  ${B}References:${X}`);
    for (const rp of refProviders) out(`    ${icon(rp.enabled !== false)} ${rp.provider as string}`);

    // OCR
    out(`\n${B}OCR:${X} mode=${ocr.ocrMode}`);
    const ocrProviders = ocr.providers as Array<Record<string, unknown>>;
    for (const op of ocrProviders) {
      const on = op.enabled !== false;
      let detail = "";
      if (op.serviceUrl != null) detail += `url=${op.serviceUrl as string}  `;
      if (op.token != null) detail += `[token: ${mask(op.token as string)}]  `;
      if (op.apiKey != null) detail += `[key: ${mask(op.apiKey as string)}]  `;
      if (op.apiUrl != null) detail += `url=${op.apiUrl as string}  `;
      if (op.modelVersion != null) detail += `version=${op.modelVersion as string}  `;
      if (op.confidenceThreshold != null) detail += `confidence=${op.confidenceThreshold as number}  `;
      if (op.timeoutMs != null) detail += `timeout=${op.timeoutMs as number}ms`;
      out(`  ${icon(on)} ${(op.provider as string).padEnd(15)} ${detail.trim()}`);
    }

    // Journal Quality
    out(`\n${B}Journal Quality:${X}`);
    const es = (jq?.easyScholar ?? {}) as Record<string, unknown>;
    out(
      `  easyScholar: ${es.enabled === true ? `${G}enabled${X}` : "disabled"}  [key: ${mask(es.secretKey as string)}]`,
    );
    out(
      `  cacheTtlDays=${jq?.cacheTtlDays}  tiers: T1≥${(jq?.tierThresholds as Record<string, unknown>)?.tier1MinIf} T2≥${(jq?.tierThresholds as Record<string, unknown>)?.tier2MinIf} T3≥${(jq?.tierThresholds as Record<string, unknown>)?.tier3MinIf}`,
    );

    // Reindex
    if (s.reindexRequired === true) {
      out(`\n${Y}⚠ Re-index required — embedding model changed (text cached, no re-OCR needed)${X}`);
    }
    out("");
  });

settings
  .command("get")
  .argument("<section>")
  .action(async (section: string) => {
    if (!SETTINGS_SECTIONS.includes(section as SettingsSection)) {
      die(`Unknown section: ${section}\nSections: ${SETTINGS_SECTIONS.join(", ")}`);
    }
    await ensureDaemon();
    const s = await daemonFetch<Record<string, unknown>>("/api/settings");
    const data = getSettingsSection(s, section as SettingsSection);
    out(JSON.stringify(data, null, 2));
  });

settings
  .command("set")
  .argument("<section>")
  .argument("[key]")
  .argument("[value]")
  .option("--file <path>", "JSON file for full section replacement")
  .action(async (section: string, key?: string, value?: string, opts?: { file?: string }) => {
    if (!(WRITABLE_SECTIONS as readonly string[]).includes(section)) {
      die(`Section "${section}" is not writable.\nWritable sections: ${WRITABLE_SECTIONS.join(", ")}`);
    }
    const sec = section as SettingsSection;
    await ensureDaemon();

    const apiPath = `/api/settings/${SECTION_TO_API[sec]}`;
    let newBody: unknown;
    let displayValue: unknown;

    if (opts?.file != null) {
      if (!existsSync(opts.file)) die(`File not found: ${opts.file}`);
      newBody = JSON.parse(readFileSync(opts.file, "utf-8"));
      displayValue = newBody;
    } else if (sec === "contactEmail") {
      // Scalar section: first positional arg is the value (no key concept)
      const email = key;
      if (email == null) die(`Usage: citemine settings set contactEmail <email>`);
      const s = await daemonFetch<Record<string, unknown>>("/api/settings");
      newBody = { ...(getSettingsSection(s, "search") as Record<string, unknown>), contactEmail: email };
      displayValue = email;
    } else if (sec === "onlineSearch") {
      // Sub-view of /api/settings/search: must POST full search body shape.
      // Read full onlineSearch, deepSet, send entire body so Zod validates the
      // required provider arrays in addition to the scalar field being changed.
      if (key == null || value == null) die(`Usage: citemine settings set onlineSearch <key> <value>`);
      const s = await daemonFetch<Record<string, unknown>>("/api/settings");
      const merged = JSON.parse(JSON.stringify(s.onlineSearch ?? {})) as Record<string, unknown>;
      deepSet(merged, key, parseValue(value));
      newBody = merged;
      displayValue = merged;
    } else {
      if (key == null || value == null) die(`Usage: citemine settings set <section> <key> <value>`);
      const s = await daemonFetch<Record<string, unknown>>("/api/settings");
      const current = getSettingsSection(s, sec) as Record<string, unknown>;
      const merged = JSON.parse(JSON.stringify(current));
      deepSet(merged, key, parseValue(value));
      newBody = merged;
      displayValue = merged;
    }

    await daemonFetch(apiPath, { body: newBody });
    out(`${G}Updated:${X} ${section}`);
    // Show new value (re-fetch for contactEmail to confirm persisted; otherwise echo body)
    if (sec === "contactEmail") {
      const updated = await daemonFetch<Record<string, unknown>>("/api/settings");
      out(`contactEmail = ${updated.contactEmail as string}`);
    } else {
      out(typeof displayValue === "string" ? displayValue : JSON.stringify(displayValue, null, 2));
    }
  });

const preset = settings.command("preset").description("Preset management");

preset.command("list").action(async () => {
  await ensureDaemon();
  const names = await daemonFetch<string[]>("/api/settings/presets", { body: { action: "list" } });
  out(`\n  ${B}Presets${X} (${names.length})\n`);
  for (const n of names) out(`  - ${n}`);
  out("");
});

preset
  .command("get")
  .argument("<name>")
  .action(async (name: string) => {
    await ensureDaemon();
    const data = await daemonFetch("/api/settings/presets", { body: { action: "get", name } });
    out(JSON.stringify(data, null, 2));
  });

preset
  .command("apply")
  .argument("[name]", "Preset name (omit when using --file)")
  .option("--file <path>", "Read preset from a local JSON file instead of ${DATA_DIR}/presets/<name>.json")
  .action(async (name: string | undefined, opts: { file?: string }) => {
    await ensureDaemon();
    let data: unknown;
    let label: string;
    if (opts.file != null) {
      if (!existsSync(opts.file)) die(`File not found: ${opts.file}`);
      data = JSON.parse(readFileSync(opts.file, "utf-8"));
      label = opts.file;
    } else {
      if (name == null) die("Usage: citemine settings preset apply <name> | --file <path>");
      data = await daemonFetch("/api/settings/presets", { body: { action: "get", name } });
      label = name;
    }
    await daemonFetch("/api/settings/presets", { body: { action: "apply", name: name ?? "(file)", data } });
    out(`${G}Applied preset: ${label}${X}`);
  });

preset
  .command("save")
  .argument("<name>")
  .action(async (name: string) => {
    await ensureDaemon();
    // Snapshot the full RuntimeSettings (incl. credentials) into ${DATA_DIR}/presets/<name>.json
    const s = await daemonFetch<Record<string, unknown>>("/api/settings");
    // /api/settings adds a top-level reindexRequired — strip before saving
    const { reindexRequired: _, ...payload } = s;
    await daemonFetch("/api/settings/presets", { body: { action: "save", name, data: payload } });
    out(`${G}Saved preset: ${name}${X}`);
  });

preset
  .command("delete")
  .argument("<name>")
  .action(async (name: string) => {
    await ensureDaemon();
    await daemonFetch("/api/settings/presets", { body: { action: "delete", name } });
    out(`${G}Deleted preset: ${name}${X}`);
  });

settings.command("reset").action(async () => {
  await ensureDaemon();
  await daemonFetch("/api/settings/reset", { method: "POST" });
  out(`${G}Settings reset to defaults.${X} Papers and queries are preserved.`);
  out(`  Configure providers via 'citemine settings preset apply <name>' or 'citemine settings set <section>'.`);
});

settings
  .command("reload")
  .description("Force reload provider caches after direct DB edits (dev tool)")
  .action(async () => {
    await ensureDaemon();
    await daemonFetch("/api/settings/reload", { method: "POST" });
    out(`${G}Provider caches invalidated.${X} Next request will re-read embedding/reranker config from DB.`);
  });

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
    activeCancel = { path: "/api/browser-connector/jobs", taskId: job.id };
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
      activeCancel = undefined;
    }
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
