import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
process.env["TRACE"] ??= "1";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { db, sqlite } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import { runEvaluator } from "@/Services/Query/DeepResearch/Evaluator";
import { runWriter } from "@/Services/Query/DeepResearch/Writer";
import type { SseWriter, SseEventType } from "@/Lib/SSE";
import type { ResearchStatus, EvaluationResult, WriterHandoff } from "@/Types/DeepResearch";
import type { RetrieveResult } from "@/Types/Library";
import { getCorpusOverview } from "@/Services/Library/PaperRepository";
import { listLibraries } from "@/Services/Library";
import { getSettings } from "@/Services/Settings";
import { CandidateCache } from "@/Services/Query/DeepResearch/CandidateCache";
import { UserInteractionRegistry } from "@/Services/Query/DeepResearch/UserInteraction";
import { registerUserInteraction } from "@/Services/Query/DeepResearch/Orchestrator";
import { createDrEventEmitter } from "@/Services/Query/DeepResearch/DrEventRepository";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { createTracer, nullTracer, isTracingEnabled } from "@/Lib/Pipeline/Tracer";
import { writeFileSync, mkdirSync } from "node:fs";
import { updateQueryStatus, updateQueryAnswer } from "@/Services/Query/QueryRepository";

await initializeDatabase();
registerAllProviders();

// ── Configuration ──────────────────────────────────────────
const LIBRARY_ID = "lib-ed9b38941188";
const QUESTION = "寒门难出贵子的底层原因和逻辑是什么？请从多方面详细查找资料，并写一个综述，综述目前的研究进展";
const MODE = (process.argv[2] ?? "full") as "eval" | "write" | "full";
// eval  = evaluator only (check if library is sufficient)
// write = skip evaluator, go straight to writer (assumes sufficient)
// full  = evaluator → (if sufficient) → writer

const queryId = `dr-resume-${Date.now()}`;
const CYAN = "\x1b[36m";
const DIM = "\x1b[2m";
const YELLOW = "\x1b[33m";
const GREEN = "\x1b[32m";
const MAGENTA = "\x1b[35m";
const RED = "\x1b[31m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

console.log(`\n${BOLD}╔══════════════════════════════════════════════════════════════╗${RESET}`);
console.log(`${BOLD}║  DR Resume — ${MODE.padEnd(46)}║${RESET}`);
console.log(`${BOLD}╚══════════════════════════════════════════════════════════════╝${RESET}\n`);
console.log(`${BOLD}Library:${RESET} ${LIBRARY_ID}`);
console.log(`${BOLD}Question:${RESET} ${QUESTION}`);
console.log(`${BOLD}Mode:${RESET} ${MODE}`);
console.log(`${DIM}Query ID: ${queryId}${RESET}\n`);

db.insert(queries)
  .values({ id: queryId, question: QUESTION, searchMode: "deep_research", libraryId: LIBRARY_ID, status: "queued" })
  .run();

// ── Paper count ────────────────────────────────────────────
const paperCount = (
  sqlite
    .prepare("SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ?")
    .get(LIBRARY_ID) as { c: number }
).c;
const fullTextCount = (
  sqlite
    .prepare(
      "SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.embedding_status = 'ready'",
    )
    .get(LIBRARY_ID) as { c: number }
).c;
console.log(`${GREEN}Library has ${paperCount} papers (${fullTextCount} with fulltext)${RESET}\n`);

// ── Synthetic ResearchStatus from known sub-questions ───────
// Reconstructed from DR logs (coordinator decomposition + Round 1+2 agent results)
// Round 2 completed agents: r2-2(SQ4), r2-6(SQ2), r2-8(SQ2), r2-10(SQ3), r2-11(SQ3),
// r2-12(SQ3), r2-13(SQ7), r2-14(SQ5), r2-15(SQ5), r2-17(SQ6), r2-18(SQ2)
const SYNTHETIC_STATUSES: ResearchStatus[] = [
  {
    subQuestion:
      "What are the relative contributions of economic capital, cultural capital, social capital, and psychological capital in transmitting socioeconomic advantage/disadvantage across generations?",
    papersIngested: 8,
    confidence: "medium",
    summary:
      "Round 1 found Sullivan (2001) showing cultural capital stronger than economic in Poland. Round 2 added Bourdieu cultural capital papers, DiMaggio cultural mobility work, and multi-country comparisons. Gap partially filled but no definitive meta-analysis on relative contributions.",
  },
  {
    subQuestion:
      "How do cultural capital, habitus, and the 'hidden curriculum' reproduce educational inequality according to Bourdieu's framework?",
    papersIngested: 18,
    confidence: "high",
    summary:
      "Round 1: 10 papers (Sullivan 2001, Jæger & Breen 2016, Zimdars 2009). Round 2 verification: r2-6 confirmed cultural capital explains part but not all class effect (Gaddis 2013, 155 cit); r2-8 confirmed hidden curriculum reproduces inequality through differentiated pedagogical practices; r2-18 confirmed habitus shapes self-depreciation and resigned attitudes (Jin et al. 2026 China SEM, Tan & Liu 2022 meta-ethnography of 37 studies). Total 18 papers from 12+ independent groups. All Q1/Q2 journals.",
  },
  {
    subQuestion:
      "Does educational expansion reduce or reinforce socioeconomic inequality? What evidence on meritocratic selection, credential inflation, and the 'effectively maintained inequality' hypothesis?",
    papersIngested: 22,
    confidence: "high",
    summary:
      "Round 1: 13 papers (Marginson 2016 616 cit, Bernardi & Gil-Hernández 2020, Breen 2009). Round 2 verification: r2-10 confirmed UK inequalities narrowed for recent cohorts but social origins gap persists (Blanden & Macmillan 2016, 9 papers from 7+ groups); r2-11 confirmed parental dependency makes expansion ineffective for mobility (16 papers); r2-12 confirmed tracking places low-SES students in vocational tracks (Kim & Kim 2024, Dumont et al. 2020). Clear pattern: expansion widens access but relative inequality persists via EMI.",
  },
  {
    subQuestion:
      "How do school-level mechanisms — tracking/streaming, peer composition, instructional strategies — interact with family SES?",
    papersIngested: 10,
    confidence: "medium",
    summary:
      "Round 1: NO papers (gap). Round 2 (r2-2): 10 papers found. Key: Terrin et al. (2022) meta-analysis — tracking increases inequality without improving efficiency; van de Werfhorst (2018) 9-country DID — de-tracking reforms reduce inequality; Atlay et al. (2019) — cognitive activation widens gaps; Gamoran et al. (2016) — poverty concentration hurts but enhanced resources can compensate. SQ4 gap FILLED by Round 2.",
  },
  {
    subQuestion:
      "What specific structural barriers in China — hukou system, urban-rural divide, regional disparities, gaokao mechanisms?",
    papersIngested: 8,
    confidence: "medium",
    summary:
      "Round 1: 5 papers (Wu & Treiman 2007, Yeung 2013). Round 2 verification: r2-14 found hukou restricts educational opportunities (Wu & Treiman hukou mobility, Zhang migrant children, Li & Zhang 2023 gaokao reform DID); r2-15 found gaokao expansion failed to deliver proportional mobility for rural youth (Duan et al. 2022 HE rural mobility, Wu & Marois). Gaps: no evidence on left-behind children (61M), limited magnitude estimates, no cross-national comparison.",
  },
  {
    subQuestion:
      "What is the role of individual effort, non-cognitive skills, grit, and resilience? Agency vs structure debate.",
    papersIngested: 7,
    confidence: "medium",
    summary:
      "Round 1: 4 papers (aspirations, Duckworth grit critique). Round 2 (r2-17): 13 papers on resilience costs — De France et al. (2022) physiological cost of resilience, counter-evidence from Meichenbaum. Resilience comes at a physiological cost — 'just work harder' is biologically constrained. Gap partially addressed.",
  },
  {
    subQuestion:
      "How does childhood poverty affect neurodevelopmental outcomes — brain structure, executive function, language acquisition, stress response?",
    papersIngested: 14,
    confidence: "high",
    summary:
      "Round 1: 11 papers (JAMA Pediatrics IF=17.1, Annual Review of Psychology IF=41.8). Round 2 verification (r2-13): cognitive stimulation mediates SES→EF→achievement pathway (Rakesh et al. 2024 JCPP Annual Review). Evidence includes meta-analysis of intervention studies, counter-evidence from individual variation in stress reactivity. Total 14 papers from 10+ groups.",
  },
  {
    subQuestion: "What policy interventions are effective in promoting educational mobility?",
    papersIngested: 5,
    confidence: "medium",
    summary:
      "Round 1: 3 papers (Yuan et al. 2025 CEL, Liu et al. 2025). Round 2: additional papers on mentoring programs and financial aid. Still limited — no RCTs on financial aid or early childhood programs found. CEL benefits urban hukou more than rural hukou (Yuan et al. 2025).",
  },
];

// ── Evaluator guidance (from Round 1 evaluator output + Round 2 improvements) ─────
const EVALUATOR_GUIDANCE = `## Evaluator Assessment (Round 1 + Round 2 updates)

### Coverage After Round 2
- SQ1 (Capital contributions): MEDIUM — partial, no meta-analysis on relative contributions
- SQ2 (Bourdieu): HIGH — 18 papers, 12+ groups, all Q1/Q2, verified by 3 agents
- SQ3 (Education expansion): HIGH — 22 papers, EMI hypothesis well-supported
- SQ4 (School mechanisms): MEDIUM — **FILLED by Round 2** (10 papers, tracking meta-analysis)
- SQ5 (China hukou): MEDIUM — 8 papers, hukou + gaokao covered, gaps in left-behind children
- SQ6 (Individual effort): MEDIUM — 7 papers, resilience costs documented
- SQ7 (Neurodevelopmental): HIGH — 14 papers, 10+ groups, JAMA/IF=41.8
- SQ8 (Policy): MEDIUM — 5 papers, CEL evidence strong but limited scope

### Writer Guidance

1. **Frame individual effort as necessary but insufficient** — neurobiological evidence (SQ7) shows poverty literally reshapes the brain, making "just work harder" inadequate.

2. **The Bourdieu framework is your strongest theoretical backbone** — SQ2 has 10 papers with HIGH confidence. Use habitus + cultural capital as the organizing lens.

3. **Education expansion is NOT the great equalizer** — SQ3 has 13 papers showing expansion widens access but preserves relative inequality (EMI hypothesis).

4. **China-specific mechanisms** — hukou, gaokao, urban-rural divide. Partially covered from SQ3/SQ5 papers.

5. **The Agency Question** — SQ6 gap limits this section. Use SQ2 (habitus) and SQ7 (resilience costs) to argue that individual effort is constrained by both cultural dispositions and biological realities.

6. **What Works?** — SQ8 gap. Present CEL evidence as strongest causal evidence for policy effectiveness.

### Key Papers to Feature
- Sullivan (2001) — cultural capital > economic capital (Poland, causal)
- Bourdieu (1984) / Jæger & Breen (2016) — habitus reproduction
- Marginson (2016) — high participation systems (616 cit)
- Terry et al. (2026) / Hu & Farah (2026) — deficit framework is wrong
- Rakesh et al. (JCPP Annual Review) — SES-cognition mechanisms

### DO NOT
- Fabricate claims for SQ1, SQ4, SQ6, SQ8 — acknowledge these as gaps
- Cite papers not in the library`;

const ac = new AbortController();
process.on("SIGINT", () => {
  console.log(`\n${YELLOW}Aborting...${RESET}`);
  ac.abort();
});

const events: Array<{ event: SseEventType; data: unknown; ts: number }> = [];
const start = Date.now();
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

const writeSse: SseWriter = (event, data) => {
  events.push({ event, data, ts: Date.now() - start });
  const t = elapsed();

  switch (event) {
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
      const buf = (thinkingBuffers.get(d.agentId) ?? "") + d.text;
      const lines = buf.split("\n");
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
      break;
    }
    case "dr_agent_start": {
      const d = data as { agentId: string; subQuestion?: string };
      const sq = d.subQuestion != null ? ` — ${d.subQuestion.slice(0, 80)}` : "";
      console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${BOLD}▶ started${RESET}${sq}`);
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
    case "progress": {
      const d = data as { level: string; message: string };
      if (d.level === "stage" || d.level === "request") {
        console.log(`${DIM}[${t}]${RESET} ${DIM}[${d.level}] ${d.message}${RESET}`);
      }
      break;
    }
    case "answer_delta": {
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
      console.log(`${DIM}[${t}]${RESET} ${DIM}${event}: ${JSON.stringify(data).slice(0, 200)}${RESET}`);
      break;
    }
  }
};

// ── Run ─────────────────────────────────────────────────────

try {
  const settings = getSettings();
  const drLlm = settings.llm.deepResearch;
  const drConfig = settings.deepResearch;
  const candidateCache = new CandidateCache();
  const userInteraction = new UserInteractionRegistry();
  const emitDrEvent = createDrEventEmitter(queryId, writeSse);
  const progress = createProgressReporter({ sseWriter: writeSse, sseLevel: "paper" });
  const tracer = isTracingEnabled() ? createTracer(queryId) : nullTracer;
  registerUserInteraction(queryId, userInteraction);
  const evidenceRegistry = new Map<string, RetrieveResult>();
  const searchLibraryCache = new Map<string, RetrieveResult[]>();
  const allLibraryIds = listLibraries().map((l) => l.id);

  updateQueryStatus(queryId, "searching");

  const ctxBase = {
    libraryId: LIBRARY_ID,
    queryId,
    write: writeSse,
    progress,
    signal: ac.signal,
    candidateCache,
    summarizer: settings.llm.summarizer,
    emitDrEvent,
    tracer,
    evidenceRegistry,
    searchLibraryCache,
    allLibraryIds,
  };

  let evaluation: EvaluationResult | null = null;

  // ── Phase 1: Evaluator ─────────────────────────────────
  if (MODE === "eval" || MODE === "full") {
    console.log(`\n${BOLD}═══ Phase 1: Evaluator ═══${RESET}\n`);
    emitDrEvent("dr_role_handoff", { from: "resume", to: "evaluator" });

    evaluation = await runEvaluator(
      QUESTION,
      SYNTHETIC_STATUSES,
      drLlm.evaluator,
      { ...ctxBase, agentId: "evaluator" },
      drConfig,
    );

    console.log(`\n${YELLOW}📊 Evaluation: ${evaluation.sufficient ? "sufficient" : "insufficient"} (${evaluation.gaps.length} gaps)${RESET}`);
    if (evaluation.gaps.length > 0) {
      for (const g of evaluation.gaps) {
        console.log(`  ${RED}→${RESET} ${g.subQuestion.slice(0, 80)}...`);
      }
    }

    if (MODE === "eval") {
      // Save evaluator output and exit
      mkdirSync("data", { recursive: true });
      const ts = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
      writeFileSync(`data/dr-resume-eval-${ts}.json`, JSON.stringify(evaluation, null, 2), "utf-8");
      console.log(`\n${DIM}Evaluation saved: data/dr-resume-eval-${ts}.json${RESET}`);
      process.exit(0);
    }

    if (!evaluation.sufficient) {
      console.log(`\n${YELLOW}Evaluation insufficient — proceeding to writer anyway (resume mode)${RESET}`);
    }
  }

  // ── Phase 2: Writer ────────────────────────────────────
  console.log(`\n${BOLD}═══ Phase 2: Writer ═══${RESET}\n`);
  emitDrEvent("dr_role_handoff", { from: "evaluator", to: "writer" });

  // Build handoff
  const evalAssessment = evaluation?.overallAssessment ?? EVALUATOR_GUIDANCE;
  const corpus = getCorpusOverview(LIBRARY_ID);
  const years = Object.keys(corpus.byYear)
    .map(Number)
    .filter((y) => y > 0)
    .sort();

  const handoff: WriterHandoff = {
    question: QUESTION,
    researchSummaries: SYNTHETIC_STATUSES.map((s) => s.summary).filter((s) => s.length > 0),
    evaluatorAssessment: evalAssessment,
    corpusOverview: {
      totalPapers: corpus.totalPapers,
      fullTextRate: corpus.totalPapers > 0 ? corpus.fullText / corpus.totalPapers : 0,
      yearRange: [years[0] ?? 0, years[years.length - 1] ?? 0],
      topJournals: corpus.topJournals.slice(0, 5),
    },
  };

  const fullAnswer = await runWriter(
    QUESTION,
    handoff,
    drLlm.writer,
    { ...ctxBase, agentId: "writer" },
    drConfig,
    ac.signal,
  );

  // ── Save ───────────────────────────────────────────────
  updateQueryAnswer(queryId, fullAnswer);
  updateQueryStatus(queryId, "done");

  const totalElapsed = elapsed();
  console.log(`\n${BOLD}══════════════════════════════════════════════════════════════${RESET}`);
  console.log(`${BOLD}  DR RESUME COMPLETE — ${totalElapsed}${RESET}`);
  console.log(`${BOLD}══════════════════════════════════════════════════════════════${RESET}\n`);

  // Stats
  const wordCount = (() => {
    const cjk = fullAnswer.match(/[一-鿿㐀-䶿぀-ゟ゠-ヿ가-힯]/g);
    const cjkCount = cjk?.length ?? 0;
    const nonCjk = fullAnswer.replace(/[一-鿿㐀-䶿぀-ゟ゠-ヿ가-힯]/g, " ");
    const latinWords = nonCjk.split(/\s+/).filter((w) => w.length > 0).length;
    return cjkCount + latinWords;
  })();
  const sectionCount = (fullAnswer.match(/^## /gm) ?? []).length;
  const citations = fullAnswer.match(/\[\d+\]/g);
  const uniqueCitations = citations != null ? new Set(citations).size : 0;

  console.log(`  ${BOLD}Answer:${RESET} ${fullAnswer.length} chars, ${wordCount} words`);
  console.log(`  ${BOLD}Sections:${RESET} ${sectionCount}`);
  console.log(`  ${BOLD}Citations:${RESET} ${uniqueCitations} unique`);

  mkdirSync("data", { recursive: true });
  const ts = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
  writeFileSync("data/last-dr-report.md", fullAnswer, "utf-8");
  writeFileSync(`data/dr-resume-report-${ts}.md`, fullAnswer, "utf-8");
  writeFileSync(`data/dr-resume-events-${ts}.json`, JSON.stringify(events, null, 2), "utf-8");
  console.log(`\n  ${DIM}Report: data/last-dr-report.md + data/dr-resume-report-${ts}.md${RESET}`);
  console.log(`  ${DIM}Events: data/dr-resume-events-${ts}.json${RESET}`);
} catch (err) {
  console.error(`\n  ${RED}${BOLD}CRASHED after ${elapsed()}: ${(err as Error).message}${RESET}`);
  console.error((err as Error).stack);
  mkdirSync("data", { recursive: true });
  const crashTs = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
  writeFileSync(`data/dr-resume-crash-${crashTs}.json`, JSON.stringify(events, null, 2), "utf-8");
  console.error(`  ${DIM}Crash events: data/dr-resume-crash-${crashTs}.json${RESET}`);
  process.exit(1);
}
