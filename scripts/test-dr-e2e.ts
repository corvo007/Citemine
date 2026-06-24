import "dotenv/config";
// Suppress ONNX Runtime shape mismatch warnings from PaddleOCR (3000+ lines of noise)
process.env["ORT_LOG_LEVEL"] = "ERROR";
// Enable pipeline tracing by default for DR E2E tests
process.env["TRACE"] ??= "1";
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
// Captured from dr_library_created event — used for DB queries after DR completes
let capturedDrLibId: string | null = null;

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
      capturedDrLibId = d.libraryId;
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
    case "dr_agent_text": {
      const d = data as { agentId: string; text: string };
      // Buffer text chunks and flush on newlines for readable output
      const buf = (thinkingBuffers.get(d.agentId) ?? "") + d.text;
      const lines = buf.split("\n");
      // Keep last incomplete line in buffer
      thinkingBuffers.set(d.agentId, lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim().length > 0) {
          console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${DIM}💬 ${line.slice(0, 200)}${RESET}`);
        }
      }
      break;
    }
    case "dr_agent_thinking": {
      const d = data as { agentId: string; text: string };
      const buf = (thinkingBuffers.get(`t-${d.agentId}`) ?? "") + d.text;
      const lines = buf.split("\n");
      thinkingBuffers.set(`t-${d.agentId}`, lines.pop() ?? "");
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
        const cached = typeof stats.cachedInputTokens === "number" && stats.cachedInputTokens > 0
          ? ` cache=${((stats.cachedInputTokens / (stats.totalInputTokens as number)) * 100).toFixed(0)}%`
          : "";
        const cost = typeof stats.estimatedCost === "number" ? ` ~$${(stats.estimatedCost as number).toFixed(4)}` : "";
        console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${GREEN}✓ done${RESET} ${steps} steps, ${tools} tools, ${inTok} in + ${outTok} out, ${dur}${util}${cached}${cost}`);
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
    case "dr_todo_update": {
      const d = data as { agentId: string; action: string; itemId?: string };
      const actionIcon = d.action === "plan" ? "📋" : d.action === "check" ? "✅" : "⏭️";
      const item = d.itemId != null ? ` ${d.itemId}` : "";
      console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${actionIcon} todo:${d.action}${item}`);
      break;
    }
    case "dr_role_handoff": {
      const d = data as { from: string; to: string; round?: number };
      const round = d.round != null ? ` (round ${d.round})` : "";
      console.log(`${DIM}[${t}]${RESET} ${BOLD}🔄 ${d.from} → ${d.to}${round}${RESET}`);
      break;
    }
    case "dr_writing_outline": {
      const d = data as { sections: Array<{ title: string }> };
      console.log(`${DIM}[${t}]${RESET} ${GREEN}📝 Outline: ${d.sections.length} sections${RESET}`);
      for (const s of d.sections) console.log(`  ${CYAN}→${RESET} ${s.title}`);
      break;
    }
    case "dr_writing_section": {
      const d = data as { sectionIndex: number; title: string; status: string };
      const icon = d.status === "searching" ? "🔍" : d.status === "writing" ? "✍️" : "✅";
      console.log(`${DIM}[${t}]${RESET} ${GREEN}${icon} Section ${d.sectionIndex + 1}: ${d.title} [${d.status}]${RESET}`);
      break;
    }
    case "dr_review_start": {
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}📋 Independent review started${RESET}`);
      break;
    }
    case "dr_review_feedback": {
      const d = data as { scores: Record<string, number>; criticalCount: number };
      const scoreStr = Object.entries(d.scores).map(([k, v]) => `${k}=${v}`).join(" ");
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}📋 Review: ${scoreStr}, ${d.criticalCount} critical${RESET}`);
      break;
    }
    case "dr_revision_start": {
      console.log(`${DIM}[${t}]${RESET} ${MAGENTA}🔄 Revision started${RESET}`);
      break;
    }
    case "dr_revision_done": {
      const d = data as { round: number };
      console.log(`${DIM}[${t}]${RESET} ${MAGENTA}🔄 Revision done (round ${d.round})${RESET}`);
      break;
    }
    case "dr_evidence_audit": {
      const d = data as { totalEvidence: number; coverageRatio: number; totalPapers: number; citedPapers: number; unmatchedCitations?: number };
      const pct = (d.coverageRatio * 100).toFixed(0);
      const color = d.coverageRatio >= 0.8 ? GREEN : YELLOW;
      const unmatched = d.unmatchedCitations != null && d.unmatchedCitations > 0 ? ` (${d.unmatchedCitations} unmatched)` : "";
      console.log(`${DIM}[${t}]${RESET} ${color}📊 Evidence audit: ${d.citedPapers}/${d.totalPapers} papers, ${d.totalEvidence} evidence chunks (${pct}%)${unmatched}${RESET}`);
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
  const ac = new AbortController();
  process.on("SIGINT", () => { console.log(`\n${YELLOW}Aborting...${RESET}`); ac.abort(); });
  await deepResearchExecute(queryId, question, undefined, write, ac.signal);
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
  // Citations are remapped from [ctx-xxx] to numeric [N] in assembleReport — count both formats
  const numericCitations = answerText.match(/\[\d+\]/g);
  const ctxCitations = answerText.match(/\[ctx-[^\]]+\]/g);
  const uniqueCitations = numericCitations != null
    ? new Set(numericCitations).size
    : ctxCitations != null ? new Set(ctxCitations).size : 0;
  // CJK-aware word count: each CJK character ≈ 1 word
  const cjkChars = answerText.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkChars?.length ?? 0;
  const nonCjk = answerText.replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g, " ");
  const latinWords = nonCjk.split(/\s+/).filter((w) => w.length > 0).length;
  const wordCount = cjkCount + latinWords;

  // Count papers in DR library
  const drLibId = capturedDrLibId ?? `dr-${queryId}`;
  if (capturedDrLibId == null) {
    console.log(`${YELLOW}Warning: dr_library_created event not captured, falling back to dr-${queryId}${RESET}`);
  }
  const drLibRow = sqlite
    .prepare("SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ?")
    .get(drLibId) as { c: number } | undefined;
  const paperCount = drLibRow?.c ?? 0;

  // Content source breakdown: full-text (with chunks) vs abstract-only
  const fullTextRow = sqlite
    .prepare("SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.embedding_status = 'ready'")
    .get(drLibId) as { c: number } | undefined;
  const fullTextCount = fullTextRow?.c ?? 0;
  const abstractOnlyCount = paperCount - fullTextCount;

  // Acquisition source breakdown (new observability columns)
  type SourceRow = { src: string | null; cnt: number };
  const sourceRows = sqlite
    .prepare("SELECT w.fulltext_source as src, COUNT(*) as cnt FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? GROUP BY w.fulltext_source")
    .all(drLibId) as SourceRow[];
  const sourceBreakdown = new Map<string, number>();
  for (const row of sourceRows) sourceBreakdown.set(row.src ?? "unknown", row.cnt);

  // Acquisition trace analysis: collect all traces to summarize provider success rates
  type TraceRow = { trace: string | null };
  const traceRows = sqlite
    .prepare("SELECT w.acquisition_trace as trace FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.acquisition_trace IS NOT NULL")
    .all(drLibId) as TraceRow[];
  const providerStats = new Map<string, { success: number; fail: number }>();
  for (const row of traceRows) {
    if (row.trace == null) continue;
    try {
      const entries = JSON.parse(row.trace) as Array<{ provider: string; success: boolean }>;
      for (const e of entries) {
        const stat = providerStats.get(e.provider) ?? { success: 0, fail: 0 };
        if (e.success) stat.success++;
        else stat.fail++;
        providerStats.set(e.provider, stat);
      }
    } catch { /* skip malformed */ }
  }

  // Among full-text papers: PDF (multi-page) vs HTML (single-page or page=0)
  type PageInfo = { workId: string; maxPage: number | null; chunkCount: number };
  const pageInfoRows = sqlite
    .prepare(`
      SELECT eo.work_id as workId, MAX(eo.page_num) as maxPage, COUNT(*) as chunkCount
      FROM evidence_objects eo
      JOIN library_works lw ON lw.work_id = eo.work_id AND lw.library_id = ?
      GROUP BY eo.work_id
    `)
    .all(drLibId) as PageInfo[];
  // Heuristic: PDF papers typically have multiple pages; HTML extraction usually has page=0 or 1
  let pdfCount = 0;
  let htmlCount = 0;
  for (const row of pageInfoRows) {
    if (row.maxPage != null && row.maxPage >= 2) {
      pdfCount++;
    } else {
      htmlCount++;
    }
  }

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

  // Fulltext acquisition stats: ingested vs successfully embedded
  const failedEmbedRow = sqlite
    .prepare("SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.embedding_status = 'failed'")
    .get(drLibId) as { c: number } | undefined;
  const failedCount = failedEmbedRow?.c ?? 0;
  const fulltextRate = paperCount > 0 ? ((fullTextCount / paperCount) * 100).toFixed(0) : "0";

  // Per-agent timing + cost
  const agentDoneEvents = events.filter((e) => e.event === "dr_agent_done");
  const agentTimings: Array<{ id: string; dur: string; steps: string; tokens: string; cost: string }> = [];
  let totalEstimatedCost = 0;
  for (const e of agentDoneEvents) {
    const d = e.data as { agentId: string; stats?: Record<string, unknown> };
    if (d.stats != null) {
      const dur = typeof d.stats.totalDurationMs === "number" ? `${(d.stats.totalDurationMs / 1000).toFixed(1)}s` : "?";
      const steps = String(d.stats.steps ?? "?");
      const inTok = typeof d.stats.totalInputTokens === "number" ? `${(d.stats.totalInputTokens / 1000).toFixed(1)}K` : "?";
      const outTok = typeof d.stats.totalOutputTokens === "number" ? `${(d.stats.totalOutputTokens / 1000).toFixed(1)}K` : "?";
      const cost = typeof d.stats.estimatedCost === "number" ? `$${d.stats.estimatedCost.toFixed(4)}` : "";
      if (typeof d.stats.estimatedCost === "number") totalEstimatedCost += d.stats.estimatedCost;
      agentTimings.push({ id: d.agentId, dur, steps, tokens: `${inTok}in+${outTok}out`, cost });
    }
  }

  console.log(`  ${BOLD}Papers:${RESET}     ${paperCount} in DR library`);
  console.log(`    ${DIM}Full-text: ${fullTextCount} (PDF: ${pdfCount}, HTML: ${htmlCount}) — ${fulltextRate}% success${RESET}`);
  console.log(`    ${DIM}Abstract-only: ${abstractOnlyCount}, Embed failed: ${failedCount}${RESET}`);
  // Acquisition source breakdown
  if (sourceBreakdown.size > 0) {
    const srcParts = [...sourceBreakdown.entries()].map(([k, v]) => `${k}: ${v}`).join(", ");
    console.log(`    ${DIM}Source: ${srcParts}${RESET}`);
  }
  // Provider success rates from acquisition traces
  if (providerStats.size > 0) {
    console.log(`    ${DIM}Provider stats:${RESET}`);
    for (const [provider, stat] of providerStats) {
      const rate = stat.success + stat.fail > 0 ? ((stat.success / (stat.success + stat.fail)) * 100).toFixed(0) : "0";
      console.log(`      ${DIM}${provider}: ${stat.success}/${stat.success + stat.fail} (${rate}%)${RESET}`);
    }
  }
  console.log(`  ${BOLD}Answer:${RESET}     ${answerText.length} chars, ${wordCount} words`);
  console.log(`  ${BOLD}Sections:${RESET}   ${sectionCount}`);
  console.log(`  ${BOLD}Tables:${RESET}     ${tableCount}`);
  console.log(`  ${BOLD}Citations:${RESET}  ${uniqueCitations} unique references`);
  console.log(`  ${BOLD}Tool calls:${RESET} ${toolCalls.length} total`);
  for (const [tool, count] of [...toolBreakdown.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${DIM}${tool}: ${count}${RESET}`);
  }
  if (agentTimings.length > 0) {
    console.log(`  ${BOLD}Agent timing:${RESET}`);
    for (const a of agentTimings) {
      console.log(`    ${DIM}${a.id}: ${a.dur}, ${a.steps} steps, ${a.tokens}${a.cost ? ` ${a.cost}` : ""}${RESET}`);
    }
    if (totalEstimatedCost > 0) {
      console.log(`  ${BOLD}Total cost:${RESET}  ~$${totalEstimatedCost.toFixed(4)}`);
    }
  }

  // ── Pipeline metrics (from structured progress events) ───
  type ProgressData = { stage?: string; status?: string; message?: string; metrics?: Record<string, unknown>; error?: string };
  const progressEvents = events.filter((e) => e.event === "progress");

  // Search funnel: aggregate all funnel events
  const funnelEvents = progressEvents.filter((e) => (e.data as ProgressData).stage === "funnel");
  if (funnelEvents.length > 0) {
    console.log(`  ${BOLD}Search funnel:${RESET} (${funnelEvents.length} searches)`);
    let totalRaw = 0, totalDeduped = 0, totalFiltered = 0, totalRanked = 0;
    for (const e of funnelEvents) {
      const m = (e.data as ProgressData).metrics as { raw: number; deduped: number; filtered: number; ranked: number } | undefined;
      if (m != null) {
        totalRaw += m.raw; totalDeduped += m.deduped; totalFiltered += m.filtered; totalRanked += m.ranked;
      }
    }
    console.log(`    ${DIM}Total: ${totalRaw} raw → ${totalDeduped} deduped → ${totalFiltered} filtered → ${totalRanked} ranked${RESET}`);
  }

  // Reranker metrics
  const rerankEvents = progressEvents.filter((e) => (e.data as ProgressData).stage === "reranker");
  if (rerankEvents.length > 0) {
    console.log(`  ${BOLD}Reranker:${RESET} (${rerankEvents.length} calls)`);
    for (const e of rerankEvents) {
      const d = e.data as ProgressData;
      if (d.status === "failed") {
        console.log(`    ${RED}Failed: ${d.error ?? "unknown"}${RESET}`);
      } else {
        const m = d.metrics as { inputCount: number; durationMs: number; minScore: number; medianScore: number; maxScore: number } | undefined;
        if (m != null) console.log(`    ${DIM}${m.inputCount} papers, ${m.durationMs}ms, scores: ${m.minScore.toFixed(3)}/${m.medianScore.toFixed(3)}/${m.maxScore.toFixed(3)}${RESET}`);
      }
    }
  }

  // Embedding stats
  const embedEvents = progressEvents.filter((e) => (e.data as ProgressData).stage === "embedding");
  if (embedEvents.length > 0) {
    for (const e of embedEvents) {
      const d = e.data as ProgressData;
      if (d.status === "failed") {
        console.log(`  ${BOLD}Embedding:${RESET}  ${RED}Failed: ${d.error ?? "unknown"}${RESET}`);
      } else {
        const m = d.metrics as { totalEmbeddings: number; batches: number } | undefined;
        if (m != null) console.log(`  ${BOLD}Embedding:${RESET}  ${m.totalEmbeddings} vectors in ${m.batches} batches`);
      }
    }
  }

  // Acquisition funnel
  const acqEvents = progressEvents.filter((e) => (e.data as ProgressData).stage === "acquisition" && (e.data as ProgressData).metrics != null);
  if (acqEvents.length > 0) {
    let totalCandidates = 0, totalIngested = 0, totalFallback = 0;
    for (const e of acqEvents) {
      const m = (e.data as ProgressData).metrics as { candidates: number; ingested: number; fallback: number } | undefined;
      if (m != null) { totalCandidates += m.candidates; totalIngested += m.ingested; totalFallback += m.fallback; }
    }
    console.log(`  ${BOLD}Acquisition:${RESET} ${totalCandidates} candidates → ${totalIngested} ingested, ${totalFallback} fallback`);
  }

  // Error events (so they don't get lost in console noise)
  const errorEvents = events.filter((e) => e.event === "error");
  const failedProgress = progressEvents.filter((e) => (e.data as ProgressData).status === "failed");
  if (errorEvents.length > 0 || failedProgress.length > 0) {
    console.log(`  ${BOLD}${RED}Errors:${RESET}`);
    for (const e of errorEvents) {
      const d = e.data as { message?: string };
      console.log(`    ${RED}[${((e.ts) / 1000).toFixed(1)}s] ${d.message ?? JSON.stringify(d)}${RESET}`);
    }
    for (const e of failedProgress) {
      const d = e.data as ProgressData;
      console.log(`    ${RED}[${d.stage ?? "?"}] ${d.message ?? ""}${d.error ? `: ${d.error}` : ""}${RESET}`);
    }
  }

  // ── Event-based validation ───────────────────────────────

  // Helper: count events by type
  const eventsByType = new Map<string, number>();
  for (const e of events) eventsByType.set(e.event, (eventsByType.get(e.event) ?? 0) + 1);

  // Stage 3: Todo workflow validation
  const todoUpdates = events.filter((e) => e.event === "dr_todo_update");
  const todoPlans = todoUpdates.filter((e) => (e.data as { action: string }).action === "plan");
  const todoChecks = todoUpdates.filter((e) => (e.data as { action: string }).action === "check");
  const roleHandoffs = events.filter((e) => e.event === "dr_role_handoff");

  // Which agents created a plan?
  const agentsWithPlan = new Set(todoPlans.map((e) => (e.data as { agentId: string }).agentId));
  const allAgentStarts = events.filter((e) => e.event === "dr_agent_start");
  const allAgentIds = new Set(allAgentStarts.map((e) => (e.data as { agentId: string }).agentId));
  // Coordinator doesn't emit dr_agent_start, check separately
  if (todoPlans.some((e) => (e.data as { agentId: string }).agentId === "coordinator")) {
    agentsWithPlan.add("coordinator");
  }

  // Stage 3: CoVe validation — check evaluator's search_library calls during evaluation phase
  const evalToolCalls = events.filter(
    (e) => e.event === "dr_agent_tool" && (e.data as { agentId: string }).agentId === "evaluator",
  );
  const evalSearchLibraryCalls = evalToolCalls.filter((e) => (e.data as { tool: string }).tool === "search_library");

  // Stage 3: Citation traversal — check if any research agent called get_references
  const researchGetRefs = events.filter(
    (e) =>
      e.event === "dr_agent_tool" &&
      (e.data as { agentId: string }).agentId.startsWith("agent-r") &&
      (e.data as { tool: string }).tool === "get_references",
  );

  // Stage 4: Writer pipeline events
  const outlineEvents = events.filter((e) => e.event === "dr_writing_outline");
  const sectionWriteEvents = events.filter((e) => e.event === "dr_writing_section");
  const reviewEvents = events.filter((e) => e.event === "dr_review_feedback");

  // Stage 5: Evidence audit
  const auditEvents = events.filter((e) => e.event === "dr_evidence_audit");
  const auditData = auditEvents.length > 0 ? (auditEvents[0]!.data as { coverageRatio: number; citedPapers: number; totalPapers: number }) : null;

  // Discussion quality: check for contradiction/conflict analysis keywords
  const discussionMatch = answerText.match(/##\s*\d*\.?\s*(?:讨论|Discussion)[^]*?(?=##|$)/i);
  const discussionText = discussionMatch != null ? discussionMatch[0] : "";
  const contradictionKeywords = ["矛盾", "争议", "异质性", "不一致", "相反", "对比", "局限", "挑战", "权衡", "不足", "contradiction", "conflict", "heterogeneity", "inconsistent", "debate", "limitation", "trade-off", "challenge", "drawback", "versus", "caveat", "discrepancy"];
  const contradictionCount = contradictionKeywords.filter((kw) => discussionText.includes(kw)).length;

  // References section
  const hasReferences = /##\s*(?:References|参考文献)/i.test(answerText);

  // Citation source diversity: count unique citation IDs (numeric or ctx- format)
  const citedIds = numericCitations != null
    ? [...new Set(numericCitations.map((m) => m.slice(1, -1)))]
    : ctxCitations != null ? [...new Set(ctxCitations.map((m) => m.slice(1, -1)))] : [];

  // ── Assertions ───────────────────────────────────────────
  console.log(`\n  ${BOLD}Checks:${RESET}`);
  const checks: Array<{ name: string; pass: boolean; detail: string; category: string }> = [
    // Basic quality
    { category: "Basic", name: "Papers ≥ 5", pass: paperCount >= 5, detail: `${paperCount}` },
    { category: "Basic", name: "Answer ≥ 1000 chars", pass: answerText.length >= 1000, detail: `${answerText.length}` },
    { category: "Basic", name: "Words ≥ 3000", pass: wordCount >= 3000, detail: `${wordCount}` },
    { category: "Basic", name: "Sections ≥ 4", pass: sectionCount >= 4, detail: `${sectionCount}` },
    { category: "Basic", name: "Tables ≥ 1", pass: tableCount >= 1, detail: `${tableCount}` },
    { category: "Basic", name: "Citations ≥ 10", pass: uniqueCitations >= 10, detail: `${uniqueCitations}` },

    // Stage 3: Todo workflow
    { category: "Todo", name: "todo_update events exist", pass: todoUpdates.length > 0, detail: `${todoUpdates.length}` },
    { category: "Todo", name: "role_handoff events exist", pass: roleHandoffs.length > 0, detail: `${roleHandoffs.length}` },
    { category: "Todo", name: "Coordinator created plan", pass: agentsWithPlan.has("coordinator"), detail: agentsWithPlan.has("coordinator") ? "yes" : "no" },
    { category: "Todo", name: "Evaluator created plan", pass: agentsWithPlan.has("evaluator"), detail: agentsWithPlan.has("evaluator") ? "yes" : "no" },
    { category: "Todo", name: "All research agents have plan", pass: [...allAgentIds].filter((id) => id.startsWith("agent-r1-")).every((id) => agentsWithPlan.has(id)), detail: `${[...allAgentIds].filter((id) => id.startsWith("agent-r1-") && agentsWithPlan.has(id)).length}/${[...allAgentIds].filter((id) => id.startsWith("agent-r1-")).length}` },
    { category: "Todo", name: "Todo checks ≥ plans", pass: todoChecks.length >= todoPlans.length, detail: `${todoChecks.length} checks / ${todoPlans.length} plans` },

    // Stage 3: Extended CoVe
    { category: "CoVe", name: "Evaluator used search_library", pass: evalSearchLibraryCalls.length >= 2, detail: `${evalSearchLibraryCalls.length} calls` },

    // Stage 3: Citation traversal (soft — depends on agent behavior)
    { category: "Discovery", name: "get_references called ≥ 1", pass: researchGetRefs.length >= 1, detail: `${researchGetRefs.length} calls` },

    // Stage 4: Writer pipeline
    { category: "Writer", name: "Outline event emitted", pass: outlineEvents.length > 0, detail: outlineEvents.length > 0 ? `${(outlineEvents[0]!.data as { sections: unknown[] }).sections.length} sections` : "missing" },
    { category: "Writer", name: "Section events emitted", pass: sectionWriteEvents.length >= 4, detail: `${sectionWriteEvents.length} events` },
    { category: "Writer", name: "Review feedback emitted", pass: reviewEvents.length > 0, detail: reviewEvents.length > 0 ? `${(reviewEvents[0]!.data as { criticalCount: number }).criticalCount} critical` : "missing" },

    // Stage 5: Evidence audit
    { category: "Audit", name: "Evidence audit emitted", pass: auditEvents.length > 0, detail: auditEvents.length > 0 ? `${auditData!.citedPapers} cited / ${auditData!.totalPapers} in registry` : "missing" },
    { category: "Audit", name: "Cited papers ≥ 10", pass: auditData != null && auditData.citedPapers >= 10, detail: auditData != null ? `${auditData.citedPapers}` : "n/a" },
    { category: "Audit", name: "Unmatched citations ≤ 5%", pass: auditData != null && auditData.citedPapers > 0 && ((auditData as { unmatchedCitations?: number }).unmatchedCitations ?? 0) / Math.max(auditData.citedPapers, 1) <= 0.05, detail: auditData != null ? `${(auditData as { unmatchedCitations?: number }).unmatchedCitations ?? "?"} / ${auditData.citedPapers} cited` : "n/a" },

    // Report quality
    { category: "Quality", name: "Has References section", pass: hasReferences, detail: hasReferences ? "yes" : "missing" },
    { category: "Quality", name: "Discussion has contradiction analysis", pass: contradictionCount >= 2, detail: `${contradictionCount} keywords found` },
  ];

  let allPass = true;
  let currentCategory = "";
  for (const c of checks) {
    if (c.category !== currentCategory) {
      currentCategory = c.category;
      console.log(`    ${DIM}── ${currentCategory} ──${RESET}`);
    }
    const icon = c.pass ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
    console.log(`    ${icon} ${c.name} (actual: ${c.detail})`);
    if (!c.pass) allPass = false;
  }

  if (allPass) {
    console.log(`\n  ${GREEN}${BOLD}ALL CHECKS PASSED${RESET}`);
  } else {
    const passCount = checks.filter((c) => c.pass).length;
    console.log(`\n  ${RED}${BOLD}${passCount}/${checks.length} CHECKS PASSED${RESET}`);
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
  // Save events even on crash for debugging
  const { mkdirSync } = await import("node:fs");
  mkdirSync("data", { recursive: true });
  const crashTs = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
  writeFileSync(`data/dr-events-crash-${crashTs}.json`, JSON.stringify(events, null, 2), "utf-8");
  console.error(`  ${DIM}Crash events saved: data/dr-events-crash-${crashTs}.json${RESET}`);
  process.exit(1);
}
