/**
 * Quality evaluation: 10 diverse questions across hot research topics
 * All sources enabled, online mode, no speed optimization
 *
 * Usage: npx tsx scripts/test-quality-eval.ts
 */

import { executeQuery } from "@/Services/Query/QueryExecutor";
import type { SseWriter } from "@/Lib/SSE";
import { initializeDatabase } from "@/DB/Seed";
import type { SseEventType } from "@/Types/Query";
import * as fs from "fs";

interface EvalResult {
  id: number;
  field: string;
  question: string;
  durationSec: number;
  evidenceCount: number;
  fullTextEvidence: number;
  abstractOnlyEvidence: number;
  citationCount: number;
  answerLength: number;
  answer: string;
  degradations: string[];
  searchStats: string;
  error?: string;
}

const QUESTIONS: Array<{ field: string; question: string }> = [
  // 1. AI/ML — multimodal LLMs (very hot, lots of OA papers on arXiv)
  {
    field: "AI/ML",
    question:
      "What are the key architectural innovations in multimodal large language models (e.g., LLaVA, GPT-4V) for vision-language understanding?",
  },
  // 2. Biomedicine — AlphaFold & protein design (top cited area)
  {
    field: "Structural Biology",
    question:
      "How has AlphaFold2 and its successors impacted computational protein structure prediction and de novo protein design?",
  },
  // 3. Energy — perovskite tandem solar cells (>34% efficiency milestone)
  {
    field: "Energy",
    question:
      "What are the current efficiency records and stability challenges of perovskite-silicon tandem solar cells?",
  },
  // 4. Medicine — GLP-1 receptor agonists (semaglutide revolution)
  {
    field: "Medicine",
    question:
      "What are the mechanisms and clinical outcomes of GLP-1 receptor agonists like semaglutide beyond glycemic control, including cardiovascular and renal benefits?",
  },
  // 5. Neuroscience — brain-computer interfaces (Neuralink era)
  {
    field: "Neuroscience",
    question:
      "What are the latest advances in invasive and non-invasive brain-computer interfaces for restoring motor function in paralyzed patients?",
  },
  // 6. Climate — carbon capture and storage (CCS/DAC)
  {
    field: "Climate Science",
    question:
      "What are the most promising direct air capture (DAC) technologies for CO2 removal, and what are their energy costs and scalability challenges?",
  },
  // 7. Immunology — CAR-T cell therapy (expanding beyond blood cancers)
  {
    field: "Immunology",
    question:
      "How is CAR-T cell therapy being adapted to treat solid tumors, and what strategies address the immunosuppressive tumor microenvironment?",
  },
  // 8. Quantum — error correction (key milestone for practical QC)
  {
    field: "Quantum Computing",
    question:
      "What progress has been made in quantum error correction codes, particularly surface codes and their implementation on superconducting qubit platforms?",
  },
  // 9. Chinese — 大模型安全与对齐 (tests multilingual + AI safety)
  {
    field: "AI安全",
    question: "大语言模型的安全对齐技术有哪些主要方法？RLHF、DPO、Constitutional AI 等方法各有什么优缺点？",
  },
  // 10. Cross-disciplinary — AI for drug discovery
  {
    field: "AI+药物研发",
    question:
      "How are deep learning methods (GNNs, diffusion models, transformers) being applied to molecular generation and virtual screening in drug discovery?",
  },
];

async function runEval(
  id: number,
  field: string,
  question: string,
): Promise<EvalResult> {
  const queryId = `eval-${id}-${Date.now()}`;
  const start = Date.now();

  const events: Array<{ event: SseEventType; data: unknown }> = [];
  const degradations: string[] = [];
  let searchStats = "";

  const write: SseWriter = (event, data) => {
    events.push({ event, data });
    if (event === "status") {
      const d = data as { step: string; detail: string; elapsedMs?: number };
      const ts = d.elapsedMs !== undefined ? `${(d.elapsedMs / 1000).toFixed(1)}s` : "---";
      process.stdout.write(`    [${ts}] ${d.step}: ${d.detail}\n`);
      if (d.step === "degradation") degradations.push(d.detail);
      if (d.detail.startsWith("Ingested") || d.detail.startsWith("Pipeline")) searchStats = d.detail;
    }
  };

  try {
    await executeQuery(queryId, question, "online", { minYear: 2023 }, undefined, write);
    const durationSec = (Date.now() - start) / 1000;

    const evidenceEvents = events.filter((e) => e.event === "evidence");
    const answerEvent = events.find((e) => e.event === "answer");
    const answerText = answerEvent !== undefined ? (answerEvent.data as { text: string }).text : "";

    // Count citations in answer ([ctx-...] or [meta-...])
    const citationMatches = answerText.match(/\[(?:ctx|meta)-[^\]]+\]/g);
    const citationCount = citationMatches !== null ? new Set(citationMatches).size : 0;

    // Count full-text vs abstract-only evidence
    const fullTextEvidence = evidenceEvents.filter(
      (e) => !(e.data as { fullTextAvailable?: boolean }).fullTextAvailable === false,
    ).length;

    return {
      id,
      field,
      question,
      durationSec,
      evidenceCount: evidenceEvents.length,
      fullTextEvidence,
      abstractOnlyEvidence: evidenceEvents.length - fullTextEvidence,
      citationCount,
      answerLength: answerText.length,
      answer: answerText,
      degradations,
      searchStats,
    };
  } catch (err) {
    return {
      id,
      field,
      question,
      durationSec: (Date.now() - start) / 1000,
      evidenceCount: 0,
      fullTextEvidence: 0,
      abstractOnlyEvidence: 0,
      citationCount: 0,
      answerLength: 0,
      answer: "",
      degradations,
      searchStats,
      error: (err as Error).message,
    };
  }
}

async function main(): Promise<void> {
  console.log("╔══════════════════════════════════════════════════════════════╗");
  console.log("║  Quality Evaluation — 10 Questions Across Hot Topics       ║");
  console.log("╚══════════════════════════════════════════════════════════════╝\n");

  // Clean up orphan embeddings first
  console.log("── Initializing DB (orphan cleanup) ──");
  await initializeDatabase();

  const results: EvalResult[] = [];

  for (let i = 0; i < QUESTIONS.length; i++) {
    const q = QUESTIONS[i]!;
    console.log(`\n── Q${i + 1}/${QUESTIONS.length}: [${q.field}] ──`);
    console.log(`  "${q.question.slice(0, 100)}${q.question.length > 100 ? "..." : ""}"\n`);

    const result = await runEval(i + 1, q.field, q.question);
    results.push(result);

    if (result.error !== undefined) {
      console.log(`  ✗ ERROR: ${result.error.slice(0, 200)}\n`);
    } else {
      console.log(
        `  ✓ ${result.durationSec.toFixed(1)}s | Evidence: ${result.evidenceCount} (${result.fullTextEvidence} full) | Citations: ${result.citationCount} | Answer: ${result.answerLength} chars\n`,
      );
    }
  }

  // ── Summary ──
  console.log("\n══════════════════════════════════════════════════════════════");
  console.log("  QUALITY SUMMARY");
  console.log("══════════════════════════════════════════════════════════════\n");

  console.log(
    "  ┌────┬──────────────────────┬───────┬──────┬──────┬──────┬───────┐",
  );
  console.log(
    "  │ Q# │ Field                │ Time  │ Evid │ Cite │ Chars│ Status│",
  );
  console.log(
    "  ├────┼──────────────────────┼───────┼──────┼──────┼──────┼───────┤",
  );

  for (const r of results) {
    const field = r.field.slice(0, 20).padEnd(20);
    const time = `${r.durationSec.toFixed(0)}s`.padStart(5);
    const evid = String(r.evidenceCount).padStart(4);
    const cite = String(r.citationCount).padStart(4);
    const chars = String(r.answerLength).padStart(5);
    const status = r.error !== undefined ? "  FAIL" : r.evidenceCount === 0 ? " 0-EV" : "   OK";
    console.log(`  │ ${String(r.id).padStart(2)} │ ${field} │${time} │${evid} │${cite} │${chars} │${status} │`);
  }

  console.log(
    "  └────┴──────────────────────┴───────┴──────┴──────┴──────┴───────┘",
  );

  // Aggregates
  const ok = results.filter((r) => r.error === undefined);
  const avgEvidence = ok.length > 0 ? ok.reduce((s, r) => s + r.evidenceCount, 0) / ok.length : 0;
  const avgCitations = ok.length > 0 ? ok.reduce((s, r) => s + r.citationCount, 0) / ok.length : 0;
  const avgLength = ok.length > 0 ? ok.reduce((s, r) => s + r.answerLength, 0) / ok.length : 0;
  const avgTime = ok.length > 0 ? ok.reduce((s, r) => s + r.durationSec, 0) / ok.length : 0;
  const zeroEvidence = ok.filter((r) => r.evidenceCount === 0).length;

  console.log(`\n  Averages: ${avgEvidence.toFixed(1)} evidence | ${avgCitations.toFixed(1)} citations | ${avgLength.toFixed(0)} chars | ${avgTime.toFixed(0)}s`);
  console.log(`  Zero-evidence queries: ${zeroEvidence}/${ok.length}`);
  console.log(`  Errors: ${results.length - ok.length}/${results.length}`);

  // Save full answers for review
  const reportPath = "data/eval-report.json";
  const report = results.map((r) => ({
    id: r.id,
    field: r.field,
    question: r.question,
    durationSec: r.durationSec,
    evidenceCount: r.evidenceCount,
    citationCount: r.citationCount,
    answerLength: r.answerLength,
    degradations: r.degradations,
    error: r.error,
    answerPreview: r.answer.slice(0, 500),
  }));
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\n  Report saved to ${reportPath}`);

  // Save full answers separately
  const fullPath = "data/eval-full-answers.md";
  const md = results
    .map(
      (r) =>
        `# Q${r.id}: [${r.field}] ${r.question}\n\n` +
        `**Evidence: ${r.evidenceCount} | Citations: ${r.citationCount} | Time: ${r.durationSec.toFixed(1)}s**\n\n` +
        (r.error !== undefined ? `**ERROR:** ${r.error}\n\n` : r.answer + "\n\n") +
        "---\n\n",
    )
    .join("");
  fs.writeFileSync(fullPath, md);
  console.log(`  Full answers saved to ${fullPath}`);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
