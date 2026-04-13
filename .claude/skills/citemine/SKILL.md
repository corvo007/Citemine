---
name: citemine
description: Use when the user needs evidence from academic papers — answering research questions with cited sources, finding papers on a topic, or producing literature reviews. CiteMine searches PubMed/S2/CrossRef/OpenAlex, downloads full text (PDF OCR + HTML extraction), and returns paragraph-level evidence passages traceable to source papers — not just titles or abstracts
---

# CiteMine — Academic Evidence Retrieval

## What it does

CiteMine turns research questions into **cited evidence**. Unlike generic search that returns paper titles, CiteMine:

- **Searches full text, not just abstracts** — downloads PDFs, runs OCR, extracts HTML, indexes at paragraph level
- **Returns evidence passages with citations** — each result is a specific paragraph from a specific paper, with title/authors/year/journal/DOI
- **Crosses multiple databases** — PubMed, Semantic Scholar, CrossRef, OpenAlex in one query
- **Builds a local library** — papers are downloaded, processed, and indexed once; future searches are instant

## When to use

**User scenarios** — the user explicitly asks for:

- "What does the literature say about [drug/mechanism/treatment]?" → `search` or `search_online`
- "Find evidence for/against [claim]" → `search` then cite specific passages
- "What papers discuss [topic]?" → `search_online` (returns actual content, not just a reference list)
- "Help me write a literature review on [topic]" → Deep Research (30-60 min comprehensive report)
- "Is there evidence that [drug X] affects [target Y]?" → `search`, present evidence with DOIs
- "I need references for my paper on [topic]" → `search_online` to discover + download papers

**Agent should proactively suggest CiteMine when:**

- The user makes a factual claim about drugs, mechanisms, or treatments that should be verified — offer to search for supporting/contradicting evidence
- The user is writing a manuscript section and needs citations — search their library before they have to ask
- The user asks a biomedical question and the LLM's training data may be outdated or uncertain — primary literature is more reliable than parametric memory
- The user mentions a drug interaction, side effect, or clinical outcome — these claims need traceable sources

**Which tool for which situation:**

| Situation | Tool | Why |
|-----------|------|-----|
| Quick fact check during writing | `search` (local, hybrid) | ≤30s, searches existing library |
| Exploring a new topic with no papers in library | `search_online` | Discovers + downloads papers from PubMed/S2/CrossRef |
| Need comprehensive coverage with structured narrative | Deep Research (CLI) | Multi-agent pipeline, 30-60 min, produces full literature review |
| Already ran `search_online`, want to check progress | `get_search_result` | Polls daemon for status + results |

## When NOT to use

**Wrong tool for these jobs:**

- **Reading/summarizing a single paper** — paste the PDF into the LLM's context window directly; CiteMine is for searching across many papers, not reading one
- **Finding a specific paper by title or author** — use Google Scholar or PubMed directly; CiteMine is for question-driven evidence retrieval, not bibliographic lookup
- **Non-academic questions** — CiteMine only searches academic databases; general knowledge questions don't need it
- **Citation formatting / bibliography management** — use Zotero; CiteMine finds evidence, it doesn't format reference lists
- **Checking citation counts, h-index, or journal rankings** — use Semantic Scholar or Google Scholar directly

**Signs the agent should NOT reach for CiteMine:**

- The user's question can be answered confidently from well-established knowledge (e.g., "what is the molecular weight of aspirin") — don't add 30s of latency for textbook facts
- The user is debugging code, discussing project architecture, or doing non-research work — CiteMine is research-only
- The user already has the answer and just needs help writing/formatting — CiteMine retrieves evidence, it doesn't write papers

## Tools

### search — Local library search (sync, ≤30s)

Search papers already in the user's library. Returns ranked evidence passages with paper metadata (title, authors, year, journal, DOI, relevance score).

- `question`: research question (natural language)
- `mode`: `"local"` (library only) or `"hybrid"` (library + online fallback, default)
- `maxResults`: 1-50, default 15

**Can do:** instant evidence retrieval from previously downloaded papers; full-text paragraph-level matching (not just abstracts); cross-language queries (English query finds Chinese papers and vice versa); combine with `hybrid` mode to automatically fall back to online if local results are insufficient.

**Cannot do:** find papers not yet in the library (use `search_online` for that); return full paper text (returns relevant paragraphs only); search by author name, DOI, or paper title (this is evidence retrieval, not bibliographic lookup).

**Tip:** Always try `search` first — if the user has built a library, results come back in seconds. You can and should reason across the returned evidence passages yourself. Only escalate to `search_online` if results are empty or insufficient. See "Self-orchestrate vs. delegate to Deep Research" for when to use DR instead.

### search_online — Online database search (async, 60-240s)

Search PubMed, Semantic Scholar, CrossRef, OpenAlex. Discovers new papers, downloads full text (PDF + HTML), runs OCR, indexes into the local library, and returns evidence.

- `question`: research question
- Returns `taskId` immediately. Poll with `get_search_result`.

**Can do:** discover papers the user doesn't have yet; download and index full text automatically; search across 4 academic databases simultaneously; all newly found papers become available for future `search` calls.

**Cannot do:** guarantee full-text access for all papers (some are behind paywalls — abstracts are still indexed); return results instantly (60-240s depending on how many papers need downloading/OCR); produce a synthesized narrative (returns ranked evidence passages, not a written review — use Deep Research for that).

**Important:** Call `search_online` once, then poll `get_search_result` repeatedly. Do NOT call `search_online` again with the same question — that starts a duplicate task.

### get_search_result — Poll online search status

- `taskId`: from `search_online`
- Returns status (`running`/`completed`/`error`/`cancelled`) + evidence when done.

**Can do:** check whether an online search has finished; retrieve the full evidence list once completed; detect errors or cancellations; return **partial evidence** while the search is still running (if evidence has been collected but the answer is still generating).

**Cannot do:** speed up the search; cancel a running search (not yet exposed via MCP).

**Tip:** Poll every 10-15 seconds. If partial evidence is returned while status is still `searching`/`answering`, you can already start reasoning with it — don't wait for completion if the user needs a quick answer.

### deep_research — Comprehensive literature review (30-60 min)

CiteMine's built-in multi-agent framework (Coordinator → Researcher → Evaluator → Writer) that autonomously runs multiple rounds of search, evidence collection, quality evaluation, and report writing. Using DR means **delegating the entire research pipeline to CiteMine's agents** instead of orchestrating it yourself. See "Self-orchestrate vs. delegate to Deep Research" for when to use DR.

The MCP tool only returns guidance — DR is too long-running for MCP timeouts. Run via CLI instead.

```
npx tsx src/CLI.ts dr start "research question"   # → taskId (returns in seconds)
npx tsx src/CLI.ts dr status <taskId>              # → phase, agent activity, event log
npx tsx src/CLI.ts dr result <taskId>              # → full report markdown (only when completed)
```

**Can do:** produce a structured literature review (introduction, themed sections, discussion, conclusion); search both local library and online databases; cite every factual claim to a specific paper paragraph; evaluate evidence sufficiency and flag gaps; save the report as a markdown file.

**Cannot do:** run within MCP tool call timeouts (must use CLI); finish quickly (30-60 min is inherent to the multi-agent process); replace expert judgment (the report is a starting point, not a final manuscript); access non-academic sources (only searches PubMed/S2/CrossRef/OpenAlex).

**How to execute DR depends on your agent environment** — see the section below.

## Self-orchestrate vs. delegate to Deep Research

`search`/`search_online` + host agent synthesis and Deep Research do the **same thing**: search → collect evidence → reason across papers → produce an answer. The difference is who runs the loop.

| | Self-orchestrate (search + you synthesize) | Delegate to DR |
|---|---|---|
| **Who orchestrates** | You (the host agent) call `search`/`search_online`, read evidence, synthesize | CiteMine's built-in agents (Coordinator → Researcher → Evaluator → Writer) |
| **Speed** | Minutes — 1-3 tool calls | 30-60 min — dozens of internal agent steps |
| **Scope** | 1-2 search rounds, 10-30 evidence passages | Multiple sub-questions, dozens of papers, iterative refinement |
| **Output** | You weave evidence into your own response | Standalone structured report (intro, themed sections, discussion, conclusion) |
| **Control** | You decide which sub-questions to pursue, when to stop | Autonomous — CiteMine's agents decide search strategy and coverage |
| **Cost** | 1-2 search calls (cheap) | Many internal LLM calls for coordination, evaluation, writing (expensive) |
| **When** | Quick answers, fact checks, writing a paragraph with citations | Comprehensive literature reviews, exploring an unfamiliar field, pre-submission evidence audits |

**Decision rule:** If you can answer the user's question with 1-3 `search` calls + your own synthesis, do that. Delegate to DR only when the user explicitly wants a literature review, or the question requires systematic coverage that would take you 10+ search rounds to do yourself.

**Do NOT default to DR** just because the question is complex. Most questions are answerable with a few evidence passages + your reasoning. DR is for when the user needs a **deliverable document**, not just an answer.

## Usage Patterns

**Default escalation path**: `search` (local, instant) → insufficient? → `search_online` (discover new papers) → need standalone literature review? → Deep Research (CLI)

For `search_online`: call once, then poll `get_search_result` every 10-15s until `completed`.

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

## How results differ from generic search

| Generic paper search | CiteMine |
|---------------------|----------|
| Returns paper titles + abstracts | Returns **specific paragraphs** from full text |
| User must open each paper to find relevant content | Evidence is pre-extracted and ranked by relevance |
| No citation metadata in results | Every passage includes title, authors, year, journal, DOI |
| Searches one database at a time | Searches PubMed + S2 + CrossRef + OpenAlex in parallel |
| Abstract-only matching misses key findings in methods/results/discussion | Full-text indexing finds evidence wherever it appears |

## Operational notes

- The daemon auto-starts on first tool call — no manual setup needed
- Online search takes 60-240s because it downloads and OCRs full papers (not just metadata)
- Once a paper is in the local library, all future searches against it are instant (≤30s)
- Evidence scores reflect both semantic relevance and source quality (journal impact, recency)
