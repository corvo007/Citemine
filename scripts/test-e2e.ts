import "dotenv/config";
/**
 * Unified E2E Pipeline Test — 8 queries across 3 modes, diverse topics.
 *
 * Prerequisites: vLLM Embedding (:8080), Reranker (:8081), LLM API key.
 * Usage: npx tsx scripts/test-e2e.ts [online|local|hybrid|all]
 */

import { executeQuery } from "@/Services/Query/QueryExecutor";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { getSettings } from "@/Services/Settings";
import { sqlite, db } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { QueryFilters, SseEventType } from "@/Types/Query";
import * as fs from "fs";

// ── Types ──

interface TestResult {
  name: string;
  field: string;
  question: string;
  mode: string;
  passed: boolean;
  durationMs: number;
  timings: Record<string, number>;
  evidenceCount: number;
  fullTextEvidence: number;
  abstractOnlyEvidence: number;
  citationCount: number;
  answerLength: number;
  answerSnippet: string;
  answer: string;
  degradations: string[];
  error?: string;
}

// ── Test matrix ──

const TESTS: Array<{
  name: string;
  field: string;
  question: string;
  mode: "online" | "local" | "hybrid";
  filters?: QueryFilters;
}> = [
  {
    name: "Multimodal LLMs",
    field: "AI/ML",
    question:
      "What are the key architectural innovations in multimodal large language models (e.g., LLaVA, GPT-4V) for vision-language understanding?",
    mode: "online",
    filters: { minYear: 2023 },
  },
  {
    name: "AlphaFold protein design",
    field: "Biology",
    question: "How has AlphaFold2 and its successors impacted computational protein structure prediction and de novo protein design?",
    mode: "online",
  },
  {
    name: "LLM safety alignment (ZH)",
    field: "AI Safety",
    question: "大语言模型的安全对齐技术有哪些主要方法？RLHF、DPO、Constitutional AI 等方法各有什么优缺点？",
    mode: "online",
    filters: { minYear: 2023 },
  },
  {
    name: "GLP-1 agonists",
    field: "Medicine",
    question:
      "What are the mechanisms and clinical outcomes of GLP-1 receptor agonists like semaglutide beyond glycemic control, including cardiovascular and renal benefits?",
    mode: "online",
  },
  {
    name: "Quantum error correction",
    field: "Quantum",
    question:
      "What progress has been made in quantum error correction codes, particularly surface codes and their implementation on superconducting qubit platforms?",
    mode: "hybrid",
    filters: { minYear: 2023 },
  },
  {
    name: "AI drug design",
    field: "Drug Discovery",
    question:
      "How are deep learning methods (GNNs, diffusion models, transformers) being applied to molecular generation and virtual screening in drug discovery?",
    mode: "hybrid",
  },
  {
    name: "Deep learning challenges",
    field: "(local)",
    question: "What are the main challenges in deep learning?",
    mode: "local",
  },
  {
    name: "Transformer architectures",
    field: "(local)",
    question: "What are the key innovations in transformer architectures for natural language processing?",
    mode: "local",
  },
];

// ── Runner ──

async function runTest(test: (typeof TESTS)[number], libraryId: string): Promise<TestResult> {
  const queryId = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const start = Date.now();
  const events: Array<{ event: SseEventType; data: unknown }> = [];
  const degradations: string[] = [];

  const write: SseWriter = (event, data) => {
    events.push({ event, data });
    if (event === "status") {
      const d = data as { step: string; detail: unknown; elapsedMs?: number };
      const detail = typeof d.detail === "object" ? JSON.stringify(d.detail) : String(d.detail);
      const ts = d.elapsedMs != null ? `[${(d.elapsedMs / 1000).toFixed(1)}s]` : "";
      process.stdout.write(`    ${ts} ${d.step}: ${detail.slice(0, 100)}\n`);
      if (d.step === "degradation") degradations.push(String(d.detail));
    }
  };

  try {
    db.insert(queries)
      .values({ id: queryId, question: test.question, searchMode: test.mode, libraryId, status: "queued" })
      .run();
    await executeQuery(queryId, test.question, test.mode, test.filters, undefined, write, libraryId);
    const durationMs = Date.now() - start;

    const evidenceEvents = events.filter(
      (e) => e.event === "evidence" && (e.data as { preliminary?: boolean }).preliminary !== true,
    );
    const answerEvent = events.find((e) => e.event === "answer");
    const answerText = answerEvent != null ? (answerEvent.data as { text: string }).text : "";

    const citationMatches = answerText.match(/\[(?:ctx|meta)-[^\]]+\]/g);
    const citationCount = citationMatches != null ? new Set(citationMatches).size : 0;

    const fullTextEvidence = evidenceEvents.filter(
      (e) => (e.data as { fullTextAvailable?: boolean }).fullTextAvailable === true,
    ).length;

    const row = sqlite.prepare("SELECT timings FROM queries WHERE id = ?").get(queryId) as
      | { timings: string | null }
      | undefined;
    const timings = row?.timings != null ? (JSON.parse(row.timings) as Record<string, number>) : {};

    return {
      name: test.name, field: test.field, question: test.question, mode: test.mode,
      passed: true, durationMs, timings,
      evidenceCount: evidenceEvents.length, fullTextEvidence,
      abstractOnlyEvidence: evidenceEvents.length - fullTextEvidence,
      citationCount, answerLength: answerText.length,
      answerSnippet: answerText.slice(0, 150).replace(/\n/g, " "),
      answer: answerText, degradations,
    };
  } catch (err) {
    return {
      name: test.name, field: test.field, question: test.question, mode: test.mode,
      passed: false, durationMs: Date.now() - start,
      timings: {}, evidenceCount: 0, fullTextEvidence: 0, abstractOnlyEvidence: 0,
      citationCount: 0, answerLength: 0, answerSnippet: "", answer: "",
      degradations, error: (err as Error).message,
    };
  }
}

function checkAssertions(r: TestResult): string[] {
  const failures: string[] = [];
  if (!r.passed) failures.push(`THREW: ${r.error}`);
  if (r.passed && r.evidenceCount === 0) failures.push("zero evidence");
  if (r.passed && r.answerLength <= 100) failures.push(`answer too short (${r.answerLength} chars)`);
  const sloMs = r.mode === "local" ? 30_000 : 60_000;
  if (r.passed && r.durationMs > sloMs) failures.push(`SLO breach: ${(r.durationMs / 1000).toFixed(1)}s > ${sloMs / 1000}s`);
  return failures;
}

// ── Main ──

async function main(): Promise<void> {
  const modeFilter = process.argv[2] ?? "all";

  console.log("╔══════════════════════════════════════════════════════════════╗");
  console.log("║  E2E Pipeline Test — 8 queries, 3 modes                    ║");
  console.log("╚══════════════════════════════════════════════════════════════╝\n");

  await initializeDatabase();
  registerAllProviders();
  // The library this run writes to; there is no current library (CITEMINE_E2E_LIBRARY overrides).
  const libraryId = process.env["CITEMINE_E2E_LIBRARY"] ?? "default";
  const settings = getSettings();

  const workCount = (
    sqlite.prepare("SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ?").get(libraryId) as { c: number }
  ).c;
  console.log(`Library: ${libraryId} (${workCount} works)`);
  console.log(`Providers: ${settings.onlineSearch.searchProviders.map((p) => p.provider).join(", ")}`);
  console.log("");

  const tests = TESTS.filter((t) => {
    if (modeFilter !== "all" && t.mode !== modeFilter) return false;
    if (t.mode === "local" && workCount === 0) {
      console.log(`  SKIP: ${t.name} (no works in library)\n`);
      return false;
    }
    return true;
  });

  const results: TestResult[] = [];
  let assertionFailures = 0;

  for (let i = 0; i < tests.length; i++) {
    const t = tests[i]!;
    console.log(`── Q${i + 1}/${tests.length}: [${t.field}] ${t.name} (${t.mode}) ──`);
    console.log(`  "${t.question.slice(0, 100)}${t.question.length > 100 ? "..." : ""}"\n`);

    const result = await runTest(t, libraryId);
    results.push(result);

    const failures = checkAssertions(result);
    if (failures.length > 0) {
      assertionFailures += failures.length;
      console.log(`  ✗ FAIL: ${failures.join("; ")}\n`);
    } else {
      console.log(
        `  ✓ ${(result.durationMs / 1000).toFixed(1)}s | Evidence: ${result.evidenceCount} (${result.fullTextEvidence} full) | Citations: ${result.citationCount} | ${result.answerLength} chars\n`,
      );
    }
  }

  // ── Summary table ──
  console.log("\n══════════════════════════════════════════════════════════════");
  console.log("  SUMMARY");
  console.log("══════════════════════════════════════════════════════════════\n");

  console.log("  ┌──────────────────────┬────────┬───────┬──────┬──────┬──────┬───────┐");
  console.log("  │ Field                │ Mode   │ Time  │ Evid │ Cite │ Chars│ Status│");
  console.log("  ├──────────────────────┼────────┼───────┼──────┼──────┼──────┼───────┤");

  for (const r of results) {
    const field = r.field.slice(0, 20).padEnd(20);
    const mode = r.mode.padEnd(6);
    const time = `${(r.durationMs / 1000).toFixed(0)}s`.padStart(5);
    const evid = String(r.evidenceCount).padStart(4);
    const cite = String(r.citationCount).padStart(4);
    const chars = String(r.answerLength).padStart(5);
    const status = r.error != null ? "  FAIL" : r.evidenceCount === 0 ? " 0-EV" : "   OK";
    console.log(`  │ ${field} │ ${mode} │${time} │${evid} │${cite} │${chars} │${status} │`);
  }

  console.log("  └──────────────────────┴────────┴───────┴──────┴──────┴──────┴───────┘");

  const ok = results.filter((r) => r.error == null);
  if (ok.length > 0) {
    const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
    console.log(
      `\n  Avg: ${avg(ok.map((r) => r.evidenceCount)).toFixed(1)} evidence | ${avg(ok.map((r) => r.citationCount)).toFixed(1)} citations | ${avg(ok.map((r) => r.answerLength)).toFixed(0)} chars | ${avg(ok.map((r) => r.durationMs / 1000)).toFixed(0)}s`,
    );
  }

  // ── SLO compliance ──
  console.log("\n── SLO Compliance ──");
  for (const r of results.filter((r) => r.passed)) {
    const slo = r.mode === "local" ? 30 : 60;
    const t = r.durationMs / 1000;
    const icon = t <= slo ? "✓" : "✗ OVER";
    console.log(`  ${icon} ${r.name} (${r.mode}): ${t.toFixed(1)}s (SLO <=${slo}s)`);
  }

  // ── Write reports ──
  fs.mkdirSync("data", { recursive: true });

  const reportPath = "data/e2e-report.json";
  fs.writeFileSync(
    reportPath,
    JSON.stringify(
      results.map((r) => ({
        name: r.name, field: r.field, question: r.question, mode: r.mode,
        passed: r.passed, durationMs: r.durationMs, timings: r.timings,
        evidenceCount: r.evidenceCount, fullTextEvidence: r.fullTextEvidence,
        abstractOnlyEvidence: r.abstractOnlyEvidence, citationCount: r.citationCount,
        answerLength: r.answerLength, degradations: r.degradations,
        error: r.error, answerPreview: r.answer.slice(0, 500),
      })),
      null,
      2,
    ),
  );
  console.log(`\n  Report: ${reportPath}`);

  const mdPath = "data/e2e-answers.md";
  const md = results
    .map(
      (r, i) =>
        `# Q${i + 1}: [${r.field}] ${r.name}\n\n` +
        `**Mode:** ${r.mode} | **Evidence:** ${r.evidenceCount} (${r.fullTextEvidence} full-text) | ` +
        `**Citations:** ${r.citationCount} | **Time:** ${(r.durationMs / 1000).toFixed(1)}s\n\n` +
        `> ${r.question}\n\n` +
        (r.error != null ? `**ERROR:** ${r.error}\n\n` : r.answer + "\n\n") +
        "---\n\n",
    )
    .join("");
  fs.writeFileSync(mdPath, md);
  console.log(`  Answers: ${mdPath}`);

  console.log(`\n  Result: ${assertionFailures === 0 ? "ALL PASSED" : `${assertionFailures} ASSERTION FAILURES`}`);
  process.exit(assertionFailures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
