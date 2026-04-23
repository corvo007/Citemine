/**
 * CiteMine MCP Server — stdio transport.
 *
 * Launched via: citemine --mcp
 * Or configured in MCP client: { "command": "npx", "args": ["tsx", "src/MCP.ts"] }
 *
 * 4 tools:
 *   search            — local search (sync, ≤30s)
 *   search_online     — online search (returns taskId for polling)
 *   get_search_result — poll for online search progress/result
 *   deep_research     — shell tool: guides user to CLI for DR
 */

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ensureDaemon, daemonFetch, daemonSSE } from "@/Lib/DaemonClient";

const server = new McpServer({
  name: "citemine",
  version: "0.1.0",
});

// ─── search (local, sync) ───

server.tool(
  "search",
  "Search your local paper library. Returns evidence passages with citations. Fast (≤30s).",
  {
    question: z.string().describe("The research question to search for"),
    mode: z
      .enum(["local", "hybrid"])
      .default("hybrid")
      .describe("Search mode: local (library only) or hybrid (library + online fallback)"),
    maxResults: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(15)
      .describe("Maximum number of evidence passages to return (default 15)"),
  },
  async ({ question, mode, maxResults }, extra) => {
    await ensureDaemon();

    // Collect evidence list (listOnly=true, no answer generation)
    const evidence: unknown[] = [];
    let error: string | undefined;
    let queryId: string | undefined;
    let abortedBeforeId = false;

    // Cancel daemon task on MCP abort (user interrupted tool call)
    const onAbort = () => {
      if (queryId != null) {
        daemonFetch(`/api/queries/${queryId}/cancel`, { method: "POST" }).catch(() => {});
      } else {
        abortedBeforeId = true;
      }
    };
    extra.signal.addEventListener("abort", onAbort, { once: true });

    try {
      await daemonSSE(
        "/api/queries",
        { question, searchMode: mode, listOnly: true },
        {
          status: (data) => {
            const d = data as { queryId?: string };
            if (d.queryId != null) {
              queryId = d.queryId;
              if (abortedBeforeId) {
                daemonFetch(`/api/queries/${queryId}/cancel`, { method: "POST" }).catch(() => {});
              }
            }
          },
          evidence: (data) => {
            const d = data as Record<string, unknown>;
            evidence.push({
              title: d.docTitle,
              authors: d.docAuthors,
              year: d.docYear,
              journal: d.docJournal,
              doi: d.docDoi,
              score: d.score,
              text: d.summary,
            });
          },
          error: (data) => {
            error = (data as { message?: string }).message ?? JSON.stringify(data);
          },
          done: () => {},
        },
        extra.signal,
      );
    } finally {
      extra.signal.removeEventListener("abort", onAbort);
    }

    if (error != null) {
      return { content: [{ type: "text" as const, text: `Error: ${error}` }], isError: true };
    }

    // Cap per-passage text to catch accidentally included full-text (normal summaries are 200-800 chars)
    const TEXT_CAP = 2000;
    const top = evidence.slice(0, maxResults);
    const total = evidence.length;

    const evidenceText = top
      .map((e, i) => {
        const ev = e as Record<string, unknown>;
        const authors = Array.isArray(ev.authors) ? ` — ${(ev.authors as string[]).slice(0, 3).join(", ")}` : "";
        const year = ev.year != null ? ` (${ev.year as number})` : "";
        const journal = ev.journal != null ? `, ${ev.journal as string}` : "";
        const doi = ev.doi != null ? ` doi:${ev.doi as string}` : "";
        const score = ev.score != null ? ` [score: ${(ev.score as number).toFixed(3)}]` : "";
        let text = (ev.text as string) ?? "";
        if (text.length > TEXT_CAP) text = text.slice(0, TEXT_CAP) + "…";
        return `[${i + 1}] ${(ev.title as string) ?? ""}${authors}${year}${journal}${doi}${score}\n${text}`;
      })
      .join("\n\n");

    const header =
      total > top.length
        ? `Showing top ${top.length} of ${total} evidence passages:\n\n`
        : `${total} evidence passages found:\n\n`;

    return {
      content: [{ type: "text" as const, text: `${header}${evidenceText}` }],
    };
  },
);

// ─── search_online (async, returns taskId) ───

server.tool(
  "search_online",
  "Search academic databases online (PubMed, Semantic Scholar, CrossRef, etc). Takes 60-240s. Returns a taskId — use get_search_result to poll for progress and results.",
  {
    question: z.string().describe("The research question to search for"),
  },
  async ({ question }, extra) => {
    await ensureDaemon();

    // Start the query and capture taskId from the first SSE event, then disconnect
    let taskId: string | undefined;
    let error: string | undefined;
    const ac = new AbortController();

    // If MCP client aborts, cancel our SSE too + cancel daemon task
    let abortedBeforeId = false;
    const onAbort = () => {
      ac.abort();
      if (taskId != null) {
        daemonFetch(`/api/queries/${taskId}/cancel`, { method: "POST" }).catch(() => {});
      } else {
        abortedBeforeId = true;
      }
    };
    extra.signal.addEventListener("abort", onAbort, { once: true });

    try {
      await daemonSSE(
        "/api/queries",
        { question, searchMode: "online" },
        {
          status: (data) => {
            const d = data as { queryId?: string };
            if (d.queryId != null) {
              taskId = d.queryId;
              if (abortedBeforeId) {
                daemonFetch(`/api/queries/${taskId}/cancel`, { method: "POST" }).catch(() => {});
              }
              // Got the taskId — abort the SSE stream (task continues in daemon)
              ac.abort();
            }
          },
          error: (data) => {
            error = (data as { message?: string }).message ?? JSON.stringify(data);
            ac.abort(); // abort early on error
          },
          done: () => {},
        },
        ac.signal,
      ).catch(() => {
        // AbortError is expected — we deliberately disconnected after getting taskId
      });
    } finally {
      extra.signal.removeEventListener("abort", onAbort);
    }

    if (error != null) {
      return { content: [{ type: "text" as const, text: `Error: ${error}` }], isError: true };
    }

    if (taskId == null) {
      return { content: [{ type: "text" as const, text: "Failed to start online search" }], isError: true };
    }

    return {
      content: [
        {
          type: "text" as const,
          text: `Online search started. Task ID: ${taskId}\n\nUse get_search_result with this taskId to check progress and retrieve results.`,
        },
      ],
    };
  },
);

// ─── get_search_result (poll) ───

server.tool(
  "get_search_result",
  "Check the status of an online search or retrieve its results. Call repeatedly until status is 'completed'.",
  {
    taskId: z.string().describe("The taskId returned by search_online"),
  },
  async ({ taskId }, extra) => {
    await ensureDaemon();

    try {
      const query = await daemonFetch<{
        status: string;
        question: string;
        answer?: string;
        contexts?: Array<{
          docTitle?: string;
          docAuthors?: string[];
          docYear?: number;
          docJournal?: string;
          score?: number;
          sourceText?: string;
        }>;
      }>(`/api/queries/${taskId}`, { signal: extra.signal });

      if (query.status === "completed" || query.status === "done") {
        const evidence = (query.contexts ?? [])
          .map((c, i) => {
            const authors = c.docAuthors != null ? ` — ${c.docAuthors.slice(0, 3).join(", ")}` : "";
            const year = c.docYear != null ? ` (${c.docYear})` : "";
            return `[${i + 1}] ${c.docTitle ?? ""}${authors}${year}\n${c.sourceText ?? ""}`;
          })
          .join("\n\n");

        const text =
          query.answer != null
            ? `${query.answer}\n\n---\nEvidence (${query.contexts?.length ?? 0} passages):\n\n${evidence}`
            : `Search complete. ${query.contexts?.length ?? 0} evidence passages found.\n\n${evidence}`;

        return { content: [{ type: "text" as const, text }] };
      }

      if (query.status === "error" || query.status === "cancelled") {
        return {
          content: [{ type: "text" as const, text: `Search ${query.status}.` }],
          isError: query.status === "error",
        };
      }

      // Still running — return partial results if evidence has been collected
      const partialCount = query.contexts?.length ?? 0;
      if (partialCount > 0) {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const partial = query
          .contexts!.map((c, i) => {
            const authors = c.docAuthors != null ? ` — ${c.docAuthors.slice(0, 3).join(", ")}` : "";
            const year = c.docYear != null ? ` (${c.docYear})` : "";
            return `[${i + 1}] ${c.docTitle ?? ""}${authors}${year}\n${c.sourceText ?? ""}`;
          })
          .join("\n\n");

        return {
          content: [
            {
              type: "text" as const,
              text: `Search in progress (status: ${query.status}). ${partialCount} evidence passages collected so far — final answer still generating.\n\nPartial evidence:\n\n${partial}\n\nCall get_search_result again to check for completion.`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: `Search is still running (status: ${query.status}). No evidence collected yet. Call get_search_result again in a few seconds.`,
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: "text" as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  },
);

// ─── deep_research (shell — guides to CLI) ───

server.tool(
  "deep_research",
  "Deep Research produces comprehensive literature reviews (30-60 min). Not available via MCP due to duration — use the CLI instead.",
  {
    question: z.string().describe("The research question (for reference only — not executed)"),
  },
  async ({ question }) => {
    const escaped = question.replace(/"/g, '\\"');
    return {
      content: [
        {
          type: "text" as const,
          text: [
            "Deep Research produces comprehensive literature reviews but takes 30-60 minutes,",
            "which exceeds MCP tool call timeouts. Use the CLI instead — the daemon runs the",
            "task independently, so the start command returns immediately.",
            "",
            "## Quick start (async — recommended)",
            "",
            `  npx tsx src/CLI.ts dr start "${escaped}"`,
            "  # → prints taskId immediately",
            "",
            `  npx tsx src/CLI.ts dr status <taskId>`,
            "  # → shows phase, agent activity, event log",
            "",
            `  npx tsx src/CLI.ts dr result <taskId>`,
            "  # → prints full report + saves markdown file (only when completed)",
            "",
            "## Streaming mode (blocks terminal until done)",
            "",
            `  npx tsx src/CLI.ts dr "${escaped}"`,
            "  # → streams progress in real-time, saves report on completion",
            "",
            "## For AI agents with shell access",
            "",
            "1. Execute `dr start` via shell — capture the taskId from output",
            "2. Poll `dr status <taskId>` every 2-5 minutes using your background/scheduling mechanism",
            "3. When status shows `completed`, run `dr result <taskId>` to retrieve the report",
            "4. Continue other work while DR runs — the daemon handles everything",
            "",
            "## For agents without shell access",
            "",
            "Ask the user to run the commands above in a terminal, then paste the report back.",
          ].join("\n"),
        },
      ],
    };
  },
);

// ─── Start server ───

async function main(): Promise<void> {
  // Ensure daemon is running before accepting MCP calls
  await ensureDaemon();

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`MCP server error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
