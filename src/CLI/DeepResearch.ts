/** `citemine dr`: start, follow and read Deep Research runs. */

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
import { writeFileSync } from "node:fs";
import { summarizeDrEvent } from "@/CLI/DrEvents";
import { globalAbort, setActiveCancel } from "@/CLI/Abort";
import { resolveDataDir } from "@/Lib/Paths";
import { out, G, X, D, die, R, Y, B, C } from "@/CLI/Output";

export function registerDrCommands(program: Command): void {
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
              setActiveCancel({ taskId: d.queryId, path: "/api/queries" });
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
          dr_agent_failed: (data) => {
            const d = data as { agentId: string; error: string };
            out(`${D}[${elapsed()}]${X} ${R}${d.agentId} failed:${X} ${d.error}`);
          },
          dr_agent_waiting: (data) => {
            const d = data as { agentId: string; attempt: number; attempts: number; seconds: number; error: string };
            out(
              `${D}[${elapsed()}]${X} ${Y}${d.agentId} waiting ${d.seconds}s for the provider (${d.attempt}/${d.attempts}):${X} ${d.error}`,
            );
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
      setActiveCancel(undefined);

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
}
