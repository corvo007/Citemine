import "dotenv/config";
// Suppress ONNX Runtime shape mismatch warnings from PaddleOCR (3000+ lines of noise)
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { deepResearchExecute, getUserInteraction } from "@/Services/Query/DeepResearch/Orchestrator";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { db, sqlite } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import type { SseWriter, SseEventType } from "@/Lib/SSE";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

await initializeDatabase();
registerAllProviders();

const question =
  process.argv[2] ??
  "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?";

const queryId = `dr-test-${Date.now()}`;
const CYAN = "\x1b[36m";
const DIM = "\x1b[2m";
const YELLOW = "\x1b[33m";
const GREEN = "\x1b[32m";
const MAGENTA = "\x1b[35m";
const RED = "\x1b[31m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

console.log(`\n${BOLD}╔══════════════════════════════════════════════════════════════╗${RESET}`);
console.log(`${BOLD}║  Deep Research E2E Test                                     ║${RESET}`);
console.log(`${BOLD}╚══════════════════════════════════════════════════════════════╝${RESET}\n`);
console.log(`${BOLD}Question:${RESET} ${question}`);
console.log(`${DIM}Query ID: ${queryId}${RESET}\n`);

db.insert(queries)
  .values({ id: queryId, question, searchMode: "deep_research", libraryId: "default", status: "queued" })
  .run();

const events: Array<{ event: SseEventType; data: unknown; ts: number }> = [];
const start = Date.now();

// Track per-agent tool call timing
const agentToolStart = new Map<string, number>();
// Track thinking buffers per agent (aggregate chunks into lines)
const thinkingBuffers = new Map<string, string>();

function elapsed(): string {
  return `${((Date.now() - start) / 1000).toFixed(1)}s`;
}

function tag(agentId: string): string {
  if (agentId.startsWith("agent-r")) return `${CYAN}[${agentId}]${RESET}`;
  if (agentId === "coordinator") return `${MAGENTA}[coordinator]${RESET}`;
  if (agentId === "evaluator") return `${YELLOW}[evaluator]${RESET}`;
  if (agentId === "writer") return `${GREEN}[writer]${RESET}`;
  return `[${agentId}]`;
}

const write: SseWriter = (event, data) => {
  const ts = Date.now() - start;
  events.push({ event, data, ts });
  const t = elapsed();

  switch (event) {
    case "dr_library_created": {
      const d = data as { libraryId: string };
      console.log(`${DIM}[${t}]${RESET} ${GREEN}Library created:${RESET} ${d.libraryId}`);
      break;
    }
    case "dr_decomposed": {
      const d = data as { subQuestions: string[] };
      console.log(`${DIM}[${t}]${RESET} ${BOLD}Decomposed into ${d.subQuestions.length} sub-questions:${RESET}`);
      for (const sq of d.subQuestions) {
        const text = typeof sq === "string" ? sq : (sq as { subQuestion: string }).subQuestion;
        console.log(`  ${CYAN}→${RESET} ${text}`);
      }
      break;
    }
    case "dr_progress": {
      const d = data as Record<string, unknown>;
      const phase = String(d.phase ?? "");
      const round = d.round != null ? ` round=${d.round}` : "";
      const agents = d.agents != null ? ` agents=${d.agents}` : "";
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}▸ ${phase}${round}${agents}${RESET}`);
      break;
    }
    case "dr_agent_thinking": {
      const d = data as { agentId: string; text: string };
      // Buffer thinking chunks and flush on newlines for readable output
      const buf = (thinkingBuffers.get(d.agentId) ?? "") + d.text;
      const lines = buf.split("\n");
      // Keep last incomplete line in buffer
      thinkingBuffers.set(d.agentId, lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim().length > 0) {
          console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${DIM}💭 ${line.slice(0, 200)}${RESET}`);
        }
      }
      break;
    }
    case "dr_agent_reasoning": {
      const d = data as { agentId: string; text: string };
      const buf = (thinkingBuffers.get(`r-${d.agentId}`) ?? "") + d.text;
      const lines = buf.split("\n");
      thinkingBuffers.set(`r-${d.agentId}`, lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim().length > 0) {
          console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${DIM}🧠 ${line.slice(0, 200)}${RESET}`);
        }
      }
      break;
    }
    case "dr_agent_tool": {
      const d = data as { agentId: string; tool: string; detail?: string };
      const detail = d.detail != null ? ` ${DIM}${d.detail.slice(0, 150)}${RESET}` : "";
      console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${BOLD}🔧 ${d.tool}${RESET}${detail}`);
      // Track start time for duration calculation
      agentToolStart.set(`${d.agentId}:${d.tool}`, Date.now());
      break;
    }
    case "dr_agent_done": {
      const d = data as { agentId: string; stats?: Record<string, unknown> };
      const stats = d.stats;
      if (stats != null) {
        const steps = stats.steps ?? "?";
        const tools = stats.toolCalls ?? "?";
        const inTok = typeof stats.totalInputTokens === "number" ? `${(stats.totalInputTokens / 1000).toFixed(1)}K` : "?";
        const outTok = typeof stats.totalOutputTokens === "number" ? `${(stats.totalOutputTokens / 1000).toFixed(1)}K` : "?";
        const dur = typeof stats.totalDurationMs === "number" ? `${(stats.totalDurationMs / 1000).toFixed(1)}s` : "?";
        const util = typeof stats.peakUtilization === "number" ? ` peak=${(stats.peakUtilization * 100).toFixed(0)}%` : "";
        console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${GREEN}✓ done${RESET} ${steps} steps, ${tools} tools, ${inTok} in + ${outTok} out, ${dur}${util}`);
      } else {
        console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${GREEN}✓ done${RESET}`);
      }
      break;
    }
    case "dr_evaluation": {
      const d = data as { sufficient?: boolean; gaps?: unknown[] };
      const status = d.sufficient ? `${GREEN}sufficient${RESET}` : `${RED}insufficient${RESET}`;
      const gaps = d.gaps != null ? ` (${d.gaps.length} gaps)` : "";
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}📊 Evaluation: ${status}${gaps}${RESET}`);
      break;
    }
    case "dr_ask_user": {
      const d = data as {
        interactionId: string;
        agentId: string;
        header?: string;
        question: string;
        options?: string[];
        isCheckpoint?: boolean;
      };
      console.log(`\n${BOLD}${YELLOW}╔══ ${d.header ?? "Question"} ══╗${RESET}`);
      console.log(`${YELLOW}║${RESET} ${d.question}`);
      if (d.options != null && d.options.length > 0) {
        for (let i = 0; i < d.options.length; i++) {
          console.log(`${YELLOW}║${RESET}   ${BOLD}[${i + 1}]${RESET} ${d.options[i]}`);
        }
      }
      console.log(`${YELLOW}║${RESET} ${DIM}(Type a number to select, or free text. Auto-proceed in 60s)${RESET}`);
      console.log(`${YELLOW}╚${"═".repeat(40)}╝${RESET}\n`);
      // Interactive input with timeout
      promptUserResponse(queryId, d.interactionId, d.options ?? []);
      break;
    }
    case "progress": {
      const d = data as { level: string; message: string };
      if (d.level === "stage" || d.level === "request") {
        console.log(`${DIM}[${t}]${RESET} ${DIM}[${d.level}] ${d.message}${RESET}`);
      }
      break;
    }
    case "answer_delta": {
      // Stream answer text inline (no prefix for clean reading)
      const d = data as { text: string };
      process.stdout.write(d.text);
      break;
    }
    case "answer": {
      process.stdout.write("\n");
      const d = data as { text: string };
      console.log(`${DIM}[${t}]${RESET} ${GREEN}${BOLD}ANSWER received${RESET} (${d.text.length} chars)`);
      break;
    }
    case "error": {
      const d = data as { message?: string };
      console.log(`${DIM}[${t}]${RESET} ${RED}ERROR: ${d.message ?? JSON.stringify(d)}${RESET}`);
      break;
    }
    default: {
      // Catch-all for any events not explicitly handled
      console.log(`${DIM}[${t}]${RESET} ${DIM}${event}: ${JSON.stringify(data).slice(0, 200)}${RESET}`);
      break;
    }
  }
};

// ── Interactive user response for dr_ask_user ──────────────

// readline only works with a real TTY — auto-respond in non-interactive mode (e.g. background)
const isInteractive = process.stdin.isTTY === true;
const rl = isInteractive ? createInterface({ input: process.stdin, output: process.stdout }) : null;

function promptUserResponse(qId: string, interactionId: string, options: string[]): void {
  if (rl == null) {
    // Non-interactive: auto-proceed with first option after short delay
    setTimeout(() => {
      console.log(`${DIM}(Non-interactive mode: auto-proceeding with default)${RESET}`);
      submitResponse(qId, interactionId, { selectedOptions: options.length > 0 ? [options[0]!] : [], freeText: "" });
    }, 1000);
    return;
  }

  const timeout = setTimeout(() => {
    console.log(`${DIM}(Auto-proceeding with default)${RESET}`);
    submitResponse(qId, interactionId, { selectedOptions: options.length > 0 ? [options[0]!] : [], freeText: "" });
  }, 60_000);

  rl.question(`${CYAN}> ${RESET}`, (answer) => {
    clearTimeout(timeout);
    const trimmed = answer.trim();
    const idx = parseInt(trimmed, 10);
    if (!isNaN(idx) && idx >= 1 && idx <= options.length) {
      submitResponse(qId, interactionId, { selectedOptions: [options[idx - 1]!], freeText: "" });
    } else {
      submitResponse(qId, interactionId, { selectedOptions: [], freeText: trimmed });
    }
  });
}

function submitResponse(
  qId: string,
  interactionId: string,
  response: { selectedOptions: string[]; freeText: string },
): void {
  const registry = getUserInteraction(qId);
  if (registry != null) {
    registry.submitResponse(interactionId, response);
    console.log(`${GREEN}✓ Response submitted${RESET}`);
  }
}

try {
  await deepResearchExecute(queryId, question, undefined, write, undefined);
  const totalElapsed = elapsed();

  // Flush remaining thinking buffers
  for (const [agentId, buf] of thinkingBuffers) {
    if (buf.trim().length > 0) {
      console.log(`${DIM}[${totalElapsed}]${RESET} [${agentId}] ${DIM}💭 ${buf.slice(0, 200)}${RESET}`);
    }
  }

  // ── Summary ──────────────────────────────────────────────
  console.log(`\n${BOLD}══════════════════════════════════════════════════════════════${RESET}`);
  console.log(`${BOLD}  DEEP RESEARCH COMPLETE — ${totalElapsed}${RESET}`);
  console.log(`${BOLD}══════════════════════════════════════════════════════════════${RESET}\n`);

  const toolCalls = events.filter((e) => e.event === "dr_agent_tool");
  const answerEvent = events.find((e) => e.event === "answer");
  const answerText = answerEvent != null ? (answerEvent.data as { text: string }).text : "";
  const citationMatches = answerText.match(/\[ctx-[^\]]+\]/g);
  const uniqueCitations = citationMatches != null ? new Set(citationMatches).size : 0;
  const wordCount = answerText.split(/\s+/).filter((w) => w.length > 0).length;

  // Count papers in DR library
  const drLibRow = sqlite
    .prepare("SELECT COUNT(*) as c FROM works WHERE library_id = ?")
    .get(`dr-${queryId}`) as { c: number } | undefined;
  const paperCount = drLibRow?.c ?? 0;

  // Count sections (## headings)
  const sectionCount = (answerText.match(/^## /gm) ?? []).length;
  // Count tables
  const tableCount = (answerText.match(/^\|.*\|.*\|/gm) ?? []).length > 0
    ? (answerText.match(/^\|[-:| ]+\|$/gm) ?? []).length
    : 0;

  // Tool call breakdown
  const toolBreakdown = new Map<string, number>();
  for (const e of toolCalls) {
    const tool = (e.data as { tool: string }).tool;
    toolBreakdown.set(tool, (toolBreakdown.get(tool) ?? 0) + 1);
  }

  console.log(`  ${BOLD}Papers:${RESET}     ${paperCount} in DR library`);
  console.log(`  ${BOLD}Answer:${RESET}     ${answerText.length} chars, ${wordCount} words`);
  console.log(`  ${BOLD}Sections:${RESET}   ${sectionCount}`);
  console.log(`  ${BOLD}Tables:${RESET}     ${tableCount}`);
  console.log(`  ${BOLD}Citations:${RESET}  ${uniqueCitations} unique [ctx-N]`);
  console.log(`  ${BOLD}Tool calls:${RESET} ${toolCalls.length} total`);
  for (const [tool, count] of [...toolBreakdown.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${DIM}${tool}: ${count}${RESET}`);
  }

  // ── Assertions ───────────────────────────────────────────
  console.log(`\n  ${BOLD}Checks:${RESET}`);
  const checks: Array<{ name: string; pass: boolean; detail: string }> = [
    { name: "Papers ≥ 5", pass: paperCount >= 5, detail: `${paperCount}` },
    { name: "Answer ≥ 1000 chars", pass: answerText.length >= 1000, detail: `${answerText.length}` },
    { name: "Words ≥ 3000", pass: wordCount >= 3000, detail: `${wordCount}` },
    { name: "Sections ≥ 4", pass: sectionCount >= 4, detail: `${sectionCount}` },
    { name: "Citations ≥ 10", pass: uniqueCitations >= 10, detail: `${uniqueCitations}` },
    { name: "Tool calls ≥ 3", pass: toolCalls.length >= 3, detail: `${toolCalls.length}` },
  ];

  let allPass = true;
  for (const c of checks) {
    const icon = c.pass ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
    console.log(`    ${icon} ${c.name} (actual: ${c.detail})`);
    if (!c.pass) allPass = false;
  }

  if (allPass) {
    console.log(`\n  ${GREEN}${BOLD}ALL CHECKS PASSED${RESET}`);
  } else {
    console.log(`\n  ${RED}${BOLD}SOME CHECKS FAILED${RESET}`);
  }

  // ── Save outputs (with timestamp to avoid overwriting) ──
  const { mkdirSync } = await import("node:fs");
  mkdirSync("data", { recursive: true });
  const ts = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-"); // e.g. 2026-03-29-01-30
  writeFileSync("data/last-dr-report.md", answerText, "utf-8");
  writeFileSync(`data/dr-report-${ts}.md`, answerText, "utf-8");
  writeFileSync(`data/dr-events-${ts}.json`, JSON.stringify(events, null, 2), "utf-8");
  console.log(`\n  ${DIM}Report saved: data/last-dr-report.md + data/dr-report-${ts}.md${RESET}`);
  console.log(`  ${DIM}Events saved: data/dr-events-${ts}.json${RESET}`);
  rl?.close();
} catch (err) {
  rl?.close();
  console.error(`\n  ${RED}${BOLD}CRASHED after ${elapsed()}: ${(err as Error).message}${RESET}`);
  console.error((err as Error).stack);
  process.exit(1);
}
