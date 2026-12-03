import "dotenv/config";
// Suppress ONNX Runtime shape mismatch warnings from PaddleOCR (3000+ lines of noise)
process.env["ORT_LOG_LEVEL"] = "ERROR";
// Enable pipeline tracing by default for DR E2E tests
process.env["TRACE"] ??= "1";
import { availabilityHeading } from "@/Services/Query/DeepResearch/ReviewIssues";
import { deepResearchExecute } from "@/Services/Query/DeepResearch/Orchestrator";
import { getUserInteraction } from "@/Services/Query/DeepResearch/UserCheckpoint";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { db, sqlite } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { SseEventType } from "@/Types/Query";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { extractMarkdownH2s } from "@/Lib/Report/MarkdownHeadings";
import { getDrReportSource } from "@/Services/Query/QueryRepository";
import { getSettings } from "@/Services/Settings";
import { resolveModel } from "@/Types/Settings";
import { detectRequestedDomainEvidence } from "@/Lib/Query/RequestedDomainEvidence";

await initializeDatabase();
registerAllProviders();

const args = process.argv.slice(2);
const modelArgIndex = args.findIndex((arg) => arg === "--model");
const inlineModelArg = args.find((arg) => arg.startsWith("--model="));
const modelId =
  inlineModelArg?.slice("--model=".length) ??
  (modelArgIndex >= 0 && modelArgIndex + 1 < args.length ? args[modelArgIndex + 1] : undefined);
const positionalArgs = args.filter((arg, index) => {
  if (arg.startsWith("--model=")) return false;
  if (arg === "--model") return false;
  if (modelArgIndex >= 0 && index === modelArgIndex + 1) return false;
  return true;
});
const question =
  positionalArgs[0] ?? "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?";
const executionOverrides = (() => {
  if (modelId == null) return undefined;
  const settings = getSettings();
  const model = resolveModel(settings.llmProviders, modelId);
  return {
    deepResearchLlm: {
      coordinator: model,
      researcher: model,
      evaluator: model,
      writer: model,
    },
    summarizer: model,
  };
})();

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
if (modelId != null) {
  console.log(`${DIM}One-run model override: ${modelId}; persistent Settings are unchanged.${RESET}\n`);
}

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

function normalizeSectionTitle(title: string): string {
  return title
    .trim()
    .replace(/^\d+(?:\.\d+)*[.)]?\s+/u, "")
    .toLowerCase()
    .replace(/\s+/gu, " ");
}

function extractH2Sections(report: string): Array<{ title: string; text: string }> {
  const headings = extractMarkdownH2s(report);
  return headings.map((heading, index) => {
    const end = headings[index + 1]?.start ?? report.length;
    return { title: heading.title, text: report.slice(heading.start, end).trim() };
  });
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
        const inTok =
          typeof stats.totalInputTokens === "number" ? `${(stats.totalInputTokens / 1000).toFixed(1)}K` : "?";
        const outTok =
          typeof stats.totalOutputTokens === "number" ? `${(stats.totalOutputTokens / 1000).toFixed(1)}K` : "?";
        const dur = typeof stats.totalDurationMs === "number" ? `${(stats.totalDurationMs / 1000).toFixed(1)}s` : "?";
        const util =
          typeof stats.peakUtilization === "number" ? ` peak=${(stats.peakUtilization * 100).toFixed(0)}%` : "";
        const cached =
          typeof stats.cachedInputTokens === "number" && stats.cachedInputTokens > 0
            ? ` cache=${((stats.cachedInputTokens / (stats.totalInputTokens as number)) * 100).toFixed(0)}%`
            : "";
        const cost = typeof stats.estimatedCost === "number" ? ` ~$${(stats.estimatedCost as number).toFixed(4)}` : "";
        console.log(
          `${DIM}[${t}]${RESET} ${tag(d.agentId)} ${GREEN}✓ done${RESET} ${steps} steps, ${tools} tools, ${inTok} in + ${outTok} out, ${dur}${util}${cached}${cost}`,
        );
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
        options?: Array<{ label: string; description?: string }>;
        isCheckpoint?: boolean;
      };
      console.log(`\n${BOLD}${YELLOW}╔══ ${d.header ?? "Question"} ══╗${RESET}`);
      console.log(`${YELLOW}║${RESET} ${d.question}`);
      if (d.options != null && d.options.length > 0) {
        for (let i = 0; i < d.options.length; i++) {
          const option = d.options[i]!;
          const description = option.description == null ? "" : ` — ${option.description}`;
          console.log(`${YELLOW}║${RESET}   ${BOLD}[${i + 1}]${RESET} ${option.label}${description}`);
        }
      }
      console.log(`${YELLOW}║${RESET} ${DIM}(Type a number to select, or free text. Auto-proceed in 60s)${RESET}`);
      console.log(`${YELLOW}╚${"═".repeat(40)}╝${RESET}\n`);
      // Interactive input with timeout
      promptUserResponse(
        queryId,
        d.interactionId,
        (d.options ?? []).map((option) => option.label),
      );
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
      const d = data as {
        thesis?: string;
        sections: Array<{ title: string; role?: string; subsections?: Array<{ title: string }> }>;
      };
      console.log(`${DIM}[${t}]${RESET} ${GREEN}📝 Outline: ${d.sections.length} sections${RESET}`);
      if (d.thesis != null && d.thesis.length > 0) console.log(`  ${DIM}Thesis: ${d.thesis}${RESET}`);
      for (const s of d.sections) {
        console.log(`  ${CYAN}→${RESET} ${s.title}${s.role != null ? ` [${s.role}]` : ""}`);
        for (const sub of s.subsections ?? []) console.log(`    ${DIM}· ${sub.title}${RESET}`);
      }
      break;
    }
    case "dr_writing_section": {
      const d = data as { sectionIndex: number; subIndex?: number; title: string; status: string };
      const icon = d.status === "searching" ? "🔍" : d.status === "writing" ? "✍️" : "✅";
      const subLabel = d.subIndex != null ? (d.subIndex === -1 ? " (Lead)" : `.${d.subIndex + 1}`) : "";
      console.log(
        `${DIM}[${t}]${RESET} ${GREEN}${icon} Section ${d.sectionIndex + 1}${subLabel}: ${d.title} [${d.status}]${RESET}`,
      );
      break;
    }
    case "dr_review_start": {
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}📋 Independent review started${RESET}`);
      break;
    }
    case "dr_review_feedback": {
      const d = data as { scores: Record<string, number>; criticalCount: number };
      const scoreStr = Object.entries(d.scores)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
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
      const d = data as {
        totalEvidence: number;
        coverageRatio: number;
        totalPapers: number;
        citedPapers: number;
        unmatchedCitations?: number;
      };
      const pct = (d.coverageRatio * 100).toFixed(0);
      const color = d.coverageRatio >= 0.8 ? GREEN : YELLOW;
      const unmatched =
        d.unmatchedCitations != null && d.unmatchedCitations > 0 ? ` (${d.unmatchedCitations} unmatched)` : "";
      console.log(
        `${DIM}[${t}]${RESET} ${color}📊 Evidence audit: ${d.citedPapers}/${d.totalPapers} papers, ${d.totalEvidence} evidence chunks (${pct}%)${unmatched}${RESET}`,
      );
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
  process.on("SIGINT", () => {
    console.log(`\n${YELLOW}Aborting...${RESET}`);
    ac.abort();
  });
  await deepResearchExecute(queryId, question, undefined, write, ac.signal, executionOverrides);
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
  const persistedReferences = getDrReportSource(queryId)?.references ?? [];
  const writingFactsEvents = events.filter((event) => event.event === "dr_writing_facts");
  const latestWritingFacts = writingFactsEvents.at(-1)?.data as { references?: unknown[] } | undefined;
  const writingFactsReferences = latestWritingFacts?.references;
  // The event carries the references without the provider's raw payloads; the stored ones keep them.
  const frozenReferencesMatch =
    Array.isArray(writingFactsReferences) &&
    JSON.stringify(writingFactsReferences) ===
      JSON.stringify(persistedReferences, (key: string, value: unknown) => (key === "rawRecord" ? undefined : value));
  const persistedReferenceKinds = persistedReferences.map((reference) =>
    reference != null && typeof reference === "object" && "kind" in reference
      ? String((reference as { kind: unknown }).kind)
      : "invalid",
  );
  const citedClinicalTrialReferences = persistedReferenceKinds.filter((kind) => kind === "clinical_trial").length;
  const citedFdaLabelReferences = persistedReferenceKinds.filter((kind) => kind === "fda_label").length;
  const citedFdaSafetyReferences = persistedReferenceKinds.filter((kind) => kind === "fda_safety").length;
  // Citations are remapped from [ctx-xxx] to numeric [N] in assembleReport — count both formats
  const numericCitations = answerText.match(/\[\d+\]/g);
  const ctxCitations = answerText.match(/\[ctx-[^\]]+\]/g);
  const uniqueCitations =
    numericCitations != null ? new Set(numericCitations).size : ctxCitations != null ? new Set(ctxCitations).size : 0;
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
    .prepare(
      "SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.embedding_status = 'ready'",
    )
    .get(drLibId) as { c: number } | undefined;
  const fullTextCount = fullTextRow?.c ?? 0;
  const abstractOnlyCount = paperCount - fullTextCount;

  // Acquisition source breakdown (new observability columns)
  type SourceRow = { src: string | null; cnt: number };
  const sourceRows = sqlite
    .prepare(
      "SELECT w.fulltext_source as src, COUNT(*) as cnt FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? GROUP BY w.fulltext_source",
    )
    .all(drLibId) as SourceRow[];
  const sourceBreakdown = new Map<string, number>();
  for (const row of sourceRows) sourceBreakdown.set(row.src ?? "unknown", row.cnt);

  // Acquisition trace analysis: collect all traces to summarize provider success rates
  type TraceRow = { trace: string | null };
  const traceRows = sqlite
    .prepare(
      "SELECT w.acquisition_trace as trace FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.acquisition_trace IS NOT NULL",
    )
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
    } catch {
      /* skip malformed */
    }
  }

  // Among full-text papers: PDF (multi-page) vs HTML (single-page or page=0)
  type PageInfo = { workId: string; maxPage: number | null; chunkCount: number };
  const pageInfoRows = sqlite
    .prepare(
      `
      SELECT eo.work_id as workId, MAX(eo.page_num) as maxPage, COUNT(*) as chunkCount
      FROM evidence_objects eo
      JOIN library_works lw ON lw.work_id = eo.work_id AND lw.library_id = ?
      GROUP BY eo.work_id
    `,
    )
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
  const tableCount =
    (answerText.match(/^\|.*\|.*\|/gm) ?? []).length > 0 ? (answerText.match(/^\|[-:| ]+\|$/gm) ?? []).length : 0;

  // Tool call breakdown
  const toolBreakdown = new Map<string, number>();
  for (const e of toolCalls) {
    const tool = (e.data as { tool: string }).tool;
    toolBreakdown.set(tool, (toolBreakdown.get(tool) ?? 0) + 1);
  }
  const clinicalTrialToolCalls =
    (toolBreakdown.get("search_clinical_trials") ?? 0) + (toolBreakdown.get("get_trial_details") ?? 0);
  const fdaLabelToolCalls = toolBreakdown.get("get_drug_label") ?? 0;
  const fdaSafetyToolCalls = toolBreakdown.get("get_drug_safety") ?? 0;

  // Fulltext acquisition stats: ingested vs successfully embedded
  const failedEmbedRow = sqlite
    .prepare(
      "SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.embedding_status = 'failed'",
    )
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
      const inTok =
        typeof d.stats.totalInputTokens === "number" ? `${(d.stats.totalInputTokens / 1000).toFixed(1)}K` : "?";
      const outTok =
        typeof d.stats.totalOutputTokens === "number" ? `${(d.stats.totalOutputTokens / 1000).toFixed(1)}K` : "?";
      const cost = typeof d.stats.estimatedCost === "number" ? `$${d.stats.estimatedCost.toFixed(4)}` : "";
      if (typeof d.stats.estimatedCost === "number") totalEstimatedCost += d.stats.estimatedCost;
      agentTimings.push({ id: d.agentId, dur, steps, tokens: `${inTok}in+${outTok}out`, cost });
    }
  }

  console.log(`  ${BOLD}Papers:${RESET}     ${paperCount} in DR library`);
  console.log(
    `    ${DIM}Full-text: ${fullTextCount} (PDF: ${pdfCount}, HTML: ${htmlCount}) — ${fulltextRate}% success${RESET}`,
  );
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
  console.log(
    `    ${DIM}Typed domain refs: CT.gov ${citedClinicalTrialReferences}, FDA label ${citedFdaLabelReferences}, FAERS ${citedFdaSafetyReferences}${RESET}`,
  );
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
  type ProgressData = {
    stage?: string;
    status?: string;
    message?: string;
    metrics?: Record<string, unknown>;
    error?: string;
  };
  const progressEvents = events.filter((e) => e.event === "progress");

  // Search funnel: aggregate all funnel events
  const funnelEvents = progressEvents.filter((e) => (e.data as ProgressData).stage === "funnel");
  if (funnelEvents.length > 0) {
    console.log(`  ${BOLD}Search funnel:${RESET} (${funnelEvents.length} searches)`);
    let totalRaw = 0,
      totalDeduped = 0,
      totalFiltered = 0,
      totalRanked = 0;
    for (const e of funnelEvents) {
      const m = (e.data as ProgressData).metrics as
        | { raw: number; deduped: number; filtered: number; ranked: number }
        | undefined;
      if (m != null) {
        totalRaw += m.raw;
        totalDeduped += m.deduped;
        totalFiltered += m.filtered;
        totalRanked += m.ranked;
      }
    }
    console.log(
      `    ${DIM}Total: ${totalRaw} raw → ${totalDeduped} deduped → ${totalFiltered} filtered → ${totalRanked} ranked${RESET}`,
    );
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
        const m = d.metrics as
          | { inputCount: number; durationMs: number; minScore: number; medianScore: number; maxScore: number }
          | undefined;
        if (m != null)
          console.log(
            `    ${DIM}${m.inputCount} papers, ${m.durationMs}ms, scores: ${m.minScore.toFixed(3)}/${m.medianScore.toFixed(3)}/${m.maxScore.toFixed(3)}${RESET}`,
          );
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
        const m = d.metrics as { vectors: number; batches: number } | undefined;
        if (m != null) console.log(`  ${BOLD}Embedding:${RESET}  ${m.vectors} vectors in ${m.batches} batches`);
      }
    }
  }

  // Acquisition funnel
  const acqEvents = progressEvents.filter(
    (e) => (e.data as ProgressData).stage === "acquisition" && (e.data as ProgressData).metrics != null,
  );
  if (acqEvents.length > 0) {
    let totalCandidates = 0,
      totalIngested = 0,
      totalFallback = 0;
    for (const e of acqEvents) {
      const m = (e.data as ProgressData).metrics as
        | { candidates: number; ingested: number; fallback: number }
        | undefined;
      if (m != null) {
        totalCandidates += m.candidates;
        totalIngested += m.ingested;
        totalFallback += m.fallback;
      }
    }
    console.log(
      `  ${BOLD}Acquisition:${RESET} ${totalCandidates} candidates → ${totalIngested} ingested, ${totalFallback} fallback`,
    );
  }

  // Error events (so they don't get lost in console noise)
  const errorEvents = events.filter((e) => e.event === "error");
  const failedProgress = progressEvents.filter((e) => (e.data as ProgressData).status === "failed");
  if (errorEvents.length > 0 || failedProgress.length > 0) {
    console.log(`  ${BOLD}${RED}Errors:${RESET}`);
    for (const e of errorEvents) {
      const d = e.data as { message?: string };
      console.log(`    ${RED}[${(e.ts / 1000).toFixed(1)}s] ${d.message ?? JSON.stringify(d)}${RESET}`);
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
  const outlineData =
    outlineEvents.length > 0
      ? (outlineEvents.at(-1)!.data as {
          thesis?: string;
          axis?: string;
          orderRationale?: string;
          sections: Array<{
            title: string;
            role?: string;
            direction?: string;
            subsections?: Array<{ title: string; direction?: string }>;
          }>;
        })
      : null;
  const outlineSections = outlineData?.sections ?? [];
  const outlineHasThesisAxis =
    typeof outlineData?.thesis === "string" &&
    outlineData.thesis.trim().length > 0 &&
    typeof outlineData?.axis === "string" &&
    outlineData.axis.trim().length > 0 &&
    typeof outlineData?.orderRationale === "string" &&
    outlineData.orderRationale.trim().length > 0;
  const edgeSectionsWithoutSubsections =
    outlineSections.length >= 3 &&
    (outlineSections[0]?.subsections?.length ?? 0) === 0 &&
    (outlineSections.at(-1)?.subsections?.length ?? 0) === 0;
  const explicitlyRequestsTrialLandscape =
    /(?:clinicaltrials\.gov|ct\.gov|registry|trial)\s+(?:landscape|status|pipeline|map|inventory)/iu.test(question);
  const requestedDomainEvidence = detectRequestedDomainEvidence(question);
  const explicitlyRequestsClinicalTrials = requestedDomainEvidence.clinicalTrials;
  const explicitlyRequestsFdaLabel = requestedDomainEvidence.fdaLabel;
  const explicitlyRequestsFaers = requestedDomainEvidence.faers;
  const registryAxisPattern =
    /(?:(?:clinicaltrials\.gov|ct\.gov|registry|\bnct\b).*(?:landscape|status|pipeline|map|inventory|evidence)|(?:landscape|status|pipeline|map|inventory|evidence).*(?:clinicaltrials\.gov|ct\.gov|registry|\bnct\b))/iu;
  const sourceOrientedRegistrySections = outlineSections.filter((section) =>
    registryAxisPattern.test(`${section.title} ${section.direction ?? ""}`),
  );
  // The Writer re-emits every section with final=true as its post-revision checkpoint; skip subsection events and final repeats.
  const completedSectionEvents = sectionWriteEvents.filter((event) => {
    const data = event.data as { status?: string; final?: boolean; subIndex?: number };
    return data.status === "done" && data.final !== true && data.subIndex == null;
  });

  // Stage 5: Evidence audit
  const auditEvents = events.filter((e) => e.event === "dr_evidence_audit");
  const auditData =
    auditEvents.length > 0
      ? (auditEvents[0]!.data as {
          coverageRatio: number;
          citedPapers: number;
          totalPapers: number;
          citedClinicalTrials?: number;
          citedFdaLabels?: number;
          citedFdaSafetySnapshots?: number;
        })
      : null;

  // Final report architecture: compare emitted H2 sections to the structured outline one by one.
  // This catches an extra Conclusion/Summary H2 even when it is nested inside a generated section.
  const reportH2Sections = extractH2Sections(answerText);
  const reportH2Titles = reportH2Sections.map((section) => section.title);
  const hasAvailabilitySection = reportH2Titles.some(
    (title) => normalizeSectionTitle(title) === normalizeSectionTitle(availabilityHeading(question)),
  );
  const expectedReportH2Titles = [
    "Abstract",
    ...outlineSections.map((section) => section.title),
    ...(hasAvailabilitySection ? [availabilityHeading(question)] : []),
    "References",
  ];
  const reportH2SequenceMatches =
    reportH2Titles.length === expectedReportH2Titles.length &&
    reportH2Titles.every(
      (title, index) => normalizeSectionTitle(title) === normalizeSectionTitle(expectedReportH2Titles[index] ?? ""),
    );
  const noSeparateConclusionHeading = !reportH2Titles.some((title) =>
    /^(?:conclusion|summary|结论|总结)$/iu.test(normalizeSectionTitle(title)),
  );
  const discussionText = outlineSections.length > 0 ? (reportH2Sections[outlineSections.length]?.text ?? "") : "";
  const contradictionKeywords = [
    "矛盾",
    "争议",
    "异质性",
    "不一致",
    "相反",
    "对比",
    "局限",
    "挑战",
    "权衡",
    "不足",
    "contradiction",
    "conflict",
    "heterogeneity",
    "inconsistent",
    "debate",
    "limitation",
    "trade-off",
    "challenge",
    "drawback",
    "versus",
    "caveat",
    "discrepancy",
    "uncertainty",
    "uncertain",
    "confidence",
    "boundary",
    "open question",
    "evidence gap",
  ];
  const contradictionCount = contradictionKeywords.filter((kw) => discussionText.includes(kw)).length;

  // References and citation hygiene
  const referencesSection = reportH2Sections.find(
    (section) => normalizeSectionTitle(section.title) === normalizeSectionTitle("References"),
  );
  const hasReferences = referencesSection != null;
  const referenceEntries =
    referencesSection == null
      ? []
      : [...referencesSection.text.matchAll(/^\[(\d+)\]\s+(.+)$/gmu)].map((match) => ({
          num: Number(match[1]),
          body: match[2]?.trim() ?? "",
        }));
  const referenceNumbersContinuous = referenceEntries.every((entry, index) => entry.num === index + 1);
  const normalizedReferenceBodies = referenceEntries.map((entry) => entry.body.toLowerCase().replace(/\s+/gu, " "));
  const duplicateReferenceBodies = normalizedReferenceBodies.length - new Set(normalizedReferenceBodies).size;
  const referenceDois = referenceEntries
    .map((entry) =>
      entry.body
        .match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/iu)?.[0]
        ?.replace(/[.,;:)\]]+$/u, "")
        .toLowerCase(),
    )
    .filter((doi): doi is string => doi != null);
  const duplicateReferenceDois = referenceDois.length - new Set(referenceDois).size;
  const unknownReferencePlaceholders =
    referencesSection?.text.match(/(?:^\[\d+\]\s+Unknown\b|\bUnknown\s+(?:author|authors|journal|venue)\b)/gimu) ?? [];
  const leakedInternalTags = answerText.match(/\[(?:E\d+|ctx-[^\]]+|nct-[^\]]+|fda-(?:label|faers)-[^\]]+)\]/giu) ?? [];
  const reportWithoutReferences = answerText.replace(/\n## References\b[\s\S]*$/iu, "");
  const fdaLabelRoleCalibrated =
    citedFdaLabelReferences === 0 ||
    /(?:FDA|regulatory)\s+(?:drug\s+)?label|structured product label|prescribing information|approved indication|regulatory wording|监管标签|药品说明书|处方信息|获批适应症/iu.test(
      reportWithoutReferences,
    );
  const fdaSafetyRoleCalibrated =
    citedFdaSafetyReferences === 0 ||
    /(?:spontaneous(?: adverse[- ]event)? report|reporting signal|safety signal|signal detection|no (?:exposure )?denominator|cannot (?:establish|infer|prove)[^.。]*(?:causal|incidence|risk)|自发报告|报告信号|安全性信号|无(?:暴露)?分母|不能[^。]*(?:因果|发生率|风险))/iu.test(
      reportWithoutReferences,
    );

  // Citation source diversity: count unique citation IDs (numeric or ctx- format)
  const citedIds =
    numericCitations != null
      ? [...new Set(numericCitations.map((m) => m.slice(1, -1)))]
      : ctxCitations != null
        ? [...new Set(ctxCitations.map((m) => m.slice(1, -1)))]
        : [];

  // ── Assertions ───────────────────────────────────────────
  console.log(`\n  ${BOLD}Checks:${RESET}`);
  const checks: Array<{ name: string; pass: boolean; detail: string; category: string; hard?: boolean }> = [
    // Basic quality
    { category: "Basic", name: "Broad-review corpus ≥ 5 (soft)", pass: paperCount >= 5, detail: `${paperCount}` },
    {
      category: "Basic",
      name: "Answer ≥ 1000 chars",
      pass: answerText.length >= 1000,
      detail: `${answerText.length}`,
      hard: true,
    },
    { category: "Basic", name: "Broad-review words ≥ 3000 (soft)", pass: wordCount >= 3000, detail: `${wordCount}` },
    { category: "Basic", name: "Sections ≥ 4", pass: sectionCount >= 4, detail: `${sectionCount}` },
    {
      category: "Basic",
      name: "Broad-review citations ≥ 10 (soft)",
      pass: uniqueCitations >= 10,
      detail: `${uniqueCitations}`,
    },
    {
      category: "Basic",
      name: "No pipeline error events",
      pass: errorEvents.length === 0 && failedProgress.length === 0,
      detail: `${errorEvents.length} error / ${failedProgress.length} failed progress`,
      hard: true,
    },

    // Stage 3: Todo workflow
    {
      category: "Todo",
      name: "todo_update events exist",
      pass: todoUpdates.length > 0,
      detail: `${todoUpdates.length}`,
    },
    {
      category: "Todo",
      name: "role_handoff events exist",
      pass: roleHandoffs.length > 0,
      detail: `${roleHandoffs.length}`,
    },
    {
      category: "Todo",
      name: "Coordinator created plan",
      pass: agentsWithPlan.has("coordinator"),
      detail: agentsWithPlan.has("coordinator") ? "yes" : "no",
    },
    {
      category: "Todo",
      name: "Evaluator created plan",
      pass: agentsWithPlan.has("evaluator"),
      detail: agentsWithPlan.has("evaluator") ? "yes" : "no",
    },
    {
      category: "Todo",
      name: "All research agents have plan",
      pass: [...allAgentIds].filter((id) => id.startsWith("agent-r1-")).every((id) => agentsWithPlan.has(id)),
      detail: `${[...allAgentIds].filter((id) => id.startsWith("agent-r1-") && agentsWithPlan.has(id)).length}/${[...allAgentIds].filter((id) => id.startsWith("agent-r1-")).length}`,
    },
    {
      category: "Todo",
      name: "Todo checks ≥ plans",
      pass: todoChecks.length >= todoPlans.length,
      detail: `${todoChecks.length} checks / ${todoPlans.length} plans`,
    },

    // Stage 3: Extended CoVe
    {
      category: "CoVe",
      name: "Evaluator used search_library",
      pass: evalSearchLibraryCalls.length >= 2,
      detail: `${evalSearchLibraryCalls.length} calls`,
    },

    // Stage 3: Citation traversal (soft — depends on agent behavior)
    {
      category: "Discovery",
      name: "get_references called ≥ 1",
      pass: researchGetRefs.length >= 1,
      detail: `${researchGetRefs.length} calls`,
    },

    // Stage 4: Writer pipeline
    {
      category: "Writer",
      name: "Outline event emitted",
      pass: outlineEvents.length > 0,
      detail: outlineData != null ? `${outlineSections.length} sections` : "missing",
      hard: true,
    },
    {
      category: "Writer",
      name: "Outline has 3-9 top-level sections",
      pass: outlineSections.length >= 3 && outlineSections.length <= 9,
      detail: `${outlineSections.length}`,
      hard: true,
    },
    {
      category: "Writer",
      name: "Outline carries thesis, axis, and orderRationale",
      pass: outlineHasThesisAxis,
      detail: outlineHasThesisAxis ? "present" : "missing",
      hard: true,
    },
    {
      category: "Writer",
      name: "Opening and closing sections have no subsections",
      pass: edgeSectionsWithoutSubsections,
      detail: edgeSectionsWithoutSubsections ? "none" : "invalid subsections on edge chapter",
      hard: true,
    },
    {
      category: "Writer",
      name: "No separate Conclusion H2",
      pass: noSeparateConclusionHeading,
      detail: noSeparateConclusionHeading ? "none" : "extra conclusion heading",
      hard: true,
    },
    {
      category: "Writer",
      name: "All outline sections completed",
      pass: outlineSections.length > 0 && completedSectionEvents.length === outlineSections.length,
      detail: `${completedSectionEvents.length}/${outlineSections.length}`,
      hard: true,
    },
    {
      category: "Writer",
      name: "No source-oriented registry section unless explicitly requested",
      pass: explicitlyRequestsTrialLandscape || sourceOrientedRegistrySections.length === 0,
      detail:
        sourceOrientedRegistrySections.length === 0
          ? "none"
          : sourceOrientedRegistrySections.map((section) => section.title).join(" | "),
    },
    {
      category: "Writer",
      name: "Review feedback emitted",
      pass: reviewEvents.length > 0,
      detail:
        reviewEvents.length > 0
          ? `${(reviewEvents[0]!.data as { criticalCount: number }).criticalCount} critical`
          : "missing",
      hard: true,
    },

    // Stage 5: Evidence audit
    {
      category: "Audit",
      name: "Evidence audit emitted",
      pass: auditEvents.length > 0,
      detail:
        auditEvents.length > 0 ? `${auditData!.citedPapers} cited / ${auditData!.totalPapers} in registry` : "missing",
      hard: true,
    },
    {
      category: "Audit",
      name: "Broad-review cited papers ≥ 10 (soft)",
      pass: auditData != null && auditData.citedPapers >= 10,
      detail: auditData != null ? `${auditData.citedPapers}` : "n/a",
    },
    {
      category: "Audit",
      name: "Unmatched citations ≤ 5%",
      pass:
        auditData != null &&
        auditData.citedPapers > 0 &&
        ((auditData as { unmatchedCitations?: number }).unmatchedCitations ?? 0) / Math.max(auditData.citedPapers, 1) <=
          0.05,
      detail:
        auditData != null
          ? `${(auditData as { unmatchedCitations?: number }).unmatchedCitations ?? "?"} / ${auditData.citedPapers} cited`
          : "n/a",
      hard: true,
    },

    {
      category: "Audit",
      name: "Typed domain reference counts match the evidence audit",
      pass:
        auditData != null &&
        (auditData.citedClinicalTrials ?? 0) === citedClinicalTrialReferences &&
        (auditData.citedFdaLabels ?? 0) === citedFdaLabelReferences &&
        (auditData.citedFdaSafetySnapshots ?? 0) === citedFdaSafetyReferences,
      detail:
        auditData == null
          ? "audit missing"
          : `refs CT/FDA/FAERS=${citedClinicalTrialReferences}/${citedFdaLabelReferences}/${citedFdaSafetyReferences}; audit=${auditData.citedClinicalTrials ?? 0}/${auditData.citedFdaLabels ?? 0}/${auditData.citedFdaSafetySnapshots ?? 0}`,
      hard: true,
    },
    {
      category: "Audit",
      name: "queries.references matches the latest dr_writing_facts references apart from raw payloads",
      pass: frozenReferencesMatch,
      detail: `${persistedReferences.length} persisted / ${Array.isArray(writingFactsReferences) ? writingFactsReferences.length : "missing"} facts`,
      hard: true,
    },
    {
      category: "Audit",
      name: "Explicit ClinicalTrials.gov request produced tool calls and a typed reference",
      pass: !explicitlyRequestsClinicalTrials || (clinicalTrialToolCalls > 0 && citedClinicalTrialReferences > 0),
      detail: `${clinicalTrialToolCalls} calls / ${citedClinicalTrialReferences} refs`,
      hard: true,
    },
    {
      category: "Audit",
      name: "Explicit FDA label request produced tool calls and a typed reference",
      pass: !explicitlyRequestsFdaLabel || (fdaLabelToolCalls > 0 && citedFdaLabelReferences > 0),
      detail: `${fdaLabelToolCalls} calls / ${citedFdaLabelReferences} refs`,
      hard: true,
    },
    {
      category: "Audit",
      name: "Explicit FAERS request produced tool calls and a typed reference",
      pass: !explicitlyRequestsFaers || (fdaSafetyToolCalls > 0 && citedFdaSafetyReferences > 0),
      detail: `${fdaSafetyToolCalls} calls / ${citedFdaSafetyReferences} refs`,
      hard: true,
    },
    {
      category: "Audit",
      name: "FDA label role is semantically calibrated (soft)",
      pass: fdaLabelRoleCalibrated,
      detail: citedFdaLabelReferences === 0 ? "no FDA label cited" : `${citedFdaLabelReferences} label ref(s)`,
    },
    {
      category: "Audit",
      name: "FAERS signal limitations are stated (soft)",
      pass: fdaSafetyRoleCalibrated,
      detail: citedFdaSafetyReferences === 0 ? "no FAERS snapshot cited" : `${citedFdaSafetyReferences} FAERS ref(s)`,
    },

    // Report quality
    {
      category: "Quality",
      name: "Has References section",
      pass: hasReferences,
      detail: hasReferences ? "yes" : "missing",
      hard: true,
    },
    {
      category: "Quality",
      name: "Final H2 sequence matches Abstract + outline + optional availability + References",
      pass: reportH2SequenceMatches,
      detail: `${reportH2Titles.length}/${expectedReportH2Titles.length}`,
      hard: true,
    },
    {
      category: "Quality",
      name: "Terminal synthesis section was located",
      pass: discussionText.length > 0,
      detail: discussionText.length > 0 ? `${discussionText.length} chars` : "missing",
      hard: true,
    },
    {
      category: "Quality",
      name: "Terminal synthesis has evidence calibration",
      pass: contradictionCount >= 2,
      detail: `${contradictionCount} keywords found`,
    },
    {
      category: "Quality",
      name: "Reference numbers are continuous",
      pass: referenceEntries.length > 0 && referenceNumbersContinuous,
      detail: `${referenceEntries.length} entries`,
      hard: true,
    },
    {
      category: "Quality",
      name: "References have no Unknown placeholders",
      pass: unknownReferencePlaceholders.length === 0,
      detail: `${unknownReferencePlaceholders.length}`,
      hard: true,
    },
    {
      category: "Quality",
      name: "References have no duplicate entries or DOIs",
      pass: duplicateReferenceBodies === 0 && duplicateReferenceDois === 0,
      detail: `${duplicateReferenceBodies} exact / ${duplicateReferenceDois} DOI`,
      hard: true,
    },
    {
      category: "Quality",
      name: "No internal citation tags leaked",
      pass: leakedInternalTags.length === 0,
      detail: `${leakedInternalTags.length}`,
      hard: true,
    },
  ];

  let allPass = true;
  let currentCategory = "";
  for (const c of checks) {
    if (c.category !== currentCategory) {
      currentCategory = c.category;
      console.log(`    ${DIM}── ${currentCategory} ──${RESET}`);
    }
    const icon = c.pass ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
    console.log(`    ${icon} ${c.hard === true ? "[HARD] " : ""}${c.name} (actual: ${c.detail})`);
    if (!c.pass) allPass = false;
  }

  const hardFailures = checks.filter((check) => check.hard === true && !check.pass);

  if (allPass) {
    console.log(`\n  ${GREEN}${BOLD}ALL CHECKS PASSED${RESET}`);
  } else {
    const passCount = checks.filter((c) => c.pass).length;
    console.log(`\n  ${RED}${BOLD}${passCount}/${checks.length} CHECKS PASSED${RESET}`);
    if (hardFailures.length === 0) {
      console.log(`  ${YELLOW}All hard gates passed; remaining failures are soft diagnostics.${RESET}`);
    } else {
      console.log(`  ${RED}${hardFailures.length} hard gate(s) failed.${RESET}`);
    }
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
  if (hardFailures.length > 0) process.exitCode = 1;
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
