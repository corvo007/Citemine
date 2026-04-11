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
  },
  async ({ question, mode }) => {
    await ensureDaemon();

    // Collect results from SSE stream
    const evidence: unknown[] = [];
    let answer = "";
    let error: string | undefined;

    await daemonSSE(
      "/api/queries",
      { question, searchMode: mode },
      {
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
        answer_delta: (data) => {
          answer += (data as { text: string }).text;
        },
        error: (data) => {
          error = (data as { message?: string }).message ?? JSON.stringify(data);
        },
        done: () => {},
      },
    );

    if (error != null) {
      return { content: [{ type: "text" as const, text: `Error: ${error}` }], isError: true };
    }

    const evidenceText = evidence
      .map((e, i) => {
        const ev = e as Record<string, unknown>;
        const authors = Array.isArray(ev.authors) ? ` — ${(ev.authors as string[]).slice(0, 3).join(", ")}` : "";
        const year = ev.year != null ? ` (${ev.year as number})` : "";
        const journal = ev.journal != null ? `, ${ev.journal as string}` : "";
        return `[${i + 1}] ${(ev.title as string) ?? ""}${authors}${year}${journal}\n${(ev.text as string) ?? ""}`;
      })
      .join("\n\n");

    const text = answer
      ? `${answer}\n\n---\nEvidence (${evidence.length} passages):\n\n${evidenceText}`
      : `Found ${evidence.length} relevant passages:\n\n${evidenceText}`;

    return { content: [{ type: "text" as const, text }] };
  },
);

// ─── search_online (async, returns taskId) ───

server.tool(
  "search_online",
  "Search academic databases online (PubMed, Semantic Scholar, CrossRef, etc). Takes 60-240s. Returns a taskId — use get_search_result to poll for progress and results.",
  {
    question: z.string().describe("The research question to search for"),
  },
  async ({ question }) => {
    await ensureDaemon();

    // Start the query and capture taskId from the first SSE event, then disconnect
    let taskId: string | undefined;
    let error: string | undefined;
    const ac = new AbortController();

    await daemonSSE(
      "/api/queries",
      { question, searchMode: "online" },
      {
        status: (data) => {
          const d = data as { queryId?: string };
          if (d.queryId != null) {
            taskId = d.queryId;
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
  async ({ taskId }) => {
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
      }>(`/api/queries/${taskId}`);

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

      // Still running
      return {
        content: [
          {
            type: "text" as const,
            text: `Search is still running (status: ${query.status}). Call get_search_result again in a few seconds.`,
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
    return {
      content: [
        {
          type: "text" as const,
          text: [
            "Deep Research takes 30-60 minutes and is not suitable for MCP tool calls.",
            "Please use the CLI instead:",
            "",
            `  citemine dr "${question}"`,
            "",
            "Or for background execution:",
            "",
            `  citemine dr "${question}" &`,
            "",
            "The CLI will stream progress and save the report to a markdown file.",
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
