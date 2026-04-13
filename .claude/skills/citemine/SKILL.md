---
name: citemine
description: Use when the user asks about academic papers, literature search, research questions, drug/pharma queries, or evidence retrieval - orchestrates CiteMine MCP tools (search, search_online, get_search_result, deep_research) for cross-source academic literature search and evidence extraction
---

# CiteMine MCP Tools

Academic literature search engine for pharma/biomedical research. Searches PubMed, Semantic Scholar, CrossRef, OpenAlex. Returns evidence passages with citations traceable to source paragraphs.

## Tool Selection

```dot
digraph tool_selection {
  "Research question" [shape=doublecircle];
  "Papers already in library?" [shape=diamond];
  "Local results sufficient?" [shape=diamond];
  "Need comprehensive review?" [shape=diamond];
  "search (local)" [shape=box];
  "search_online" [shape=box];
  "dr start via Bash" [shape=box];

  "Research question" -> "Need comprehensive review?";
  "Need comprehensive review?" -> "dr start via Bash" [label="yes (30-60 min)"];
  "Need comprehensive review?" -> "Papers already in library?" [label="no"];
  "Papers already in library?" -> "search (local)" [label="yes or unsure"];
  "Papers already in library?" -> "search_online" [label="no, need new papers"];
  "search (local)" -> "Local results sufficient?" ;
  "Local results sufficient?" -> "Done" [label="yes"];
  "Local results sufficient?" -> "search_online" [label="no"];
}
```

## Tools

### search — Local library search (sync, ≤30s)

Search papers already in the user's library. Fast, first choice for most queries.

- `question`: research question (natural language)
- `mode`: `"local"` (library only) or `"hybrid"` (library + online fallback, default)
- `maxResults`: 1-50, default 15

Returns ranked evidence passages with paper metadata (title, authors, year, journal, DOI, relevance score).

### search_online — Online database search (async, 60-240s)

Search PubMed, Semantic Scholar, CrossRef, OpenAlex. Downloads and indexes new papers.

- `question`: research question
- Returns `taskId` immediately. Poll with `get_search_result`.

### get_search_result — Poll online search status

- `taskId`: from search_online
- Returns status (`running`/`completed`/`error`/`cancelled`) + evidence when done.
- Poll every 10-15 seconds until `completed`.

### deep_research — Comprehensive literature review (30-60 min)

The MCP `deep_research` tool only returns a guidance message — DR is too long-running for MCP tool calls. Run DR via the CLI instead. The daemon runs the task independently; `dr start` returns instantly.

Three CLI commands:

```
npx tsx src/CLI.ts dr start "research question"   # → taskId (returns in seconds)
npx tsx src/CLI.ts dr status <taskId>              # → phase, agent activity, event log
npx tsx src/CLI.ts dr result <taskId>              # → full report markdown (only when completed)
```

**How to execute DR depends on your agent environment** — see the section below.

## Usage Patterns

**Quick lookup** (user has papers in library):
1. `search` with `mode: "local"` or `"hybrid"`
2. Present evidence with citations

**Find new papers on a topic**:
1. `search_online` to start
2. `get_search_result` polling every 10-15s
3. Present results when completed

**Combine local + online**:
1. `search` first for immediate results
2. If insufficient, `search_online` for broader coverage
3. Merge findings

## Deep Research — Agent-Specific Guide

DR runs in the daemon (30-60 min). The agent's job is: start → poll → retrieve. The polling mechanism varies by environment.

All commands below assume `npx tsx src/CLI.ts` prefix (or `citemine` if installed globally).

### CLI agents (Claude Code / Codex CLI / Gemini CLI)

These agents can execute shell commands directly.

| Agent | Start | Poll | Notes |
|-------|-------|------|-------|
| **Claude Code** | Bash tool | `run_in_background` or `/loop` | Auto-notifies on completion. `BASH_MAX_TIMEOUT_MS` configurable |
| **Codex CLI** | exec | background (300s max) | Background terminal unreliable — prefer foreground poll |
| **Gemini CLI** | exec | background process | 5min hardcoded timeout — poll in foreground |

1. Run `dr start "question"` — capture taskId
2. Poll `dr status <taskId>` periodically (every 2-5 min) using the agent's background/scheduling mechanism
3. When `completed`, run `dr result <taskId>` to retrieve the report

### IDE agents (Cursor / Windsurf / Cline)

These agents primarily use MCP tools. The `deep_research` MCP tool returns guidance text only.

| Agent | Shell access | Background | Known limitations |
|-------|-------------|------------|-------------------|
| **Cursor** | IDE terminal | No | 10min hard timeout on terminal commands |
| **Windsurf** | IDE terminal | Buggy | Background terminal unreliable |
| **Cline** | IDE terminal | No | Terminal commands may hang |

1. If terminal execution is available: run `dr start`, then ask the user to request status checks
2. If terminal is unreliable: instruct the user to run `dr start` / `dr status` / `dr result` in an external terminal

### MCP-only clients (no shell access)

The `deep_research` tool returns the exact CLI commands. Instruct the user to:
1. Open a terminal in the project directory
2. Run `dr start` / `dr status` / `dr result` manually
3. Paste the report back if needed

## Important Notes

- Evidence text is paragraph-level extracts from full papers, not just abstracts
- Each evidence passage includes source paper metadata for proper citation
- The daemon auto-starts on first tool call; no manual setup needed
- Online search downloads full text when possible (OCR for PDFs) — this is why it takes 60-240s
