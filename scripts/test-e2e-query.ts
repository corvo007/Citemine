import "dotenv/config";
/**
 * End-to-End Pipeline Test — speed, quality, provider health.
 *
 * Prerequisites: vLLM Embedding (:8080), Reranker (:8081), LLM API key.
 * Usage: npx tsx scripts/test-e2e-query.ts [online|local|hybrid|all]
 */

import { executeQuery } from "@/Services/Query/QueryExecutor";
import type { SseWriter } from "@/Lib/SSE";
import { getSettings } from "@/Services/Settings";
import type { QueryFilters, SseEventType } from "@/Types/Query";
import { sqlite } from "@/DB/Client";

// ── Types ──

interface TestResult {
  name: string;
  question: string;
  mode: string;
  passed: boolean;
  durationMs: number;
  timings: Record<string, number>;
  evidenceCount: number;
  answerLength: number;
  answerSnippet: string;
  providerEvents: string[];
  error?: string;
}

// ── Test runner ──

async function runTest(
  name: string,
  question: string,
  searchMode: "local" | "online" | "hybrid",
  filters?: QueryFilters,
): Promise<TestResult> {
  const queryId = `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const start = Date.now();
  const events: Array<{ event: SseEventType; data: unknown }> = [];
  const providerEvents: string[] = [];

  const write: SseWriter = (event, data) => {
    events.push({ event, data });
    if (event === "status") {
      const d = data as { step: string; detail: string | Record<string, unknown>; elapsedMs?: number };
      const detail = typeof d.detail === "string" ? d.detail : JSON.stringify(d.detail);
      const t = d.elapsedMs != null ? `[${(d.elapsedMs / 1000).toFixed(1)}s]` : "";
      process.stdout.write(`    ${t} ${d.step}: ${detail.slice(0, 100)}\n`);

      // Capture provider-related events
      if (detail.includes("[Search]") || detail.includes("provider") || detail.includes("Stall")
        || detail.includes("S2 batch") || detail.includes("S2 recommendations")
        || detail.includes("degradation")) {
        providerEvents.push(detail);
      }
    }
  };

  try {
    await executeQuery(queryId, question, searchMode, filters, undefined, write);
    const durationMs = Date.now() - start;

    const evidenceEvents = events.filter((e) => e.event === "evidence");
    const answerEvent = events.find((e) => e.event === "answer");
    const answerText = answerEvent != null ? (answerEvent.data as { text: string }).text : "";

    const row = sqlite.prepare("SELECT timings FROM queries WHERE id = ?").get(queryId) as { timings: string | null } | undefined;
    const timings = row?.timings != null ? (JSON.parse(row.timings) as Record<string, number>) : {};

    return {
      name, question, mode: searchMode, passed: true, durationMs, timings,
      evidenceCount: evidenceEvents.length, answerLength: answerText.length,
      answerSnippet: answerText.slice(0, 150).replace(/\n/g, " "),
      providerEvents,
    };
  } catch (err) {
    return {
      name, question, mode: searchMode, passed: false, durationMs: Date.now() - start,
      timings: {}, evidenceCount: 0, answerLength: 0, answerSnippet: "",
      providerEvents, error: (err as Error).message,
    };
  }
}

// ── Main ──

async function main(): Promise<void> {
  const modeFilter = process.argv[2] ?? "all";

  console.log("╔══════════════════════════════════════════════════════════════╗");
  console.log("║  End-to-End Pipeline Test                                   ║");
  console.log("╚══════════════════════════════════════════════════════════════╝\n");

  // Preflight
  const settings = getSettings();
  const workCount = (sqlite.prepare("SELECT COUNT(*) as c FROM works").get() as { c: number }).c;
  const chunkCount = (sqlite.prepare("SELECT COUNT(*) as c FROM retrieval_views").get() as { c: number }).c;
  console.log(`DB: ${workCount} papers, ${chunkCount} chunks`);
  console.log(`Search providers: ${settings.onlineSearch.searchProviders.map((p) => p.provider).join(", ")}`);
  console.log(`Concurrency: initial=${settings.onlineSearch.initialConcurrency}, max=${settings.onlineSearch.maxConcurrency}`);
  console.log("");

  const results: TestResult[] = [];

  // ── Online tests (previously poor-performing queries) ──
  if (modeFilter === "all" || modeFilter === "online") {
    console.log("═══ Online: Previously poor queries ═══\n");

    console.log("── Q1: Quantum error correction (Q2 had only 1 evidence) ──");
    results.push(await runTest(
      "Online: quantum error correction",
      "What are the latest advances in quantum error correction using surface codes?",
      "online",
      { minYear: 2023 },
    ));

    console.log("\n── Q2: LLM safety alignment (Q9 返回了建筑安全) ──");
    results.push(await runTest(
      "Online: LLM安全对齐",
      "大语言模型安全对齐的主要方法有哪些？包括RLHF、DPO等技术的最新进展",
      "online",
      { minYear: 2023 },
    ));

    console.log("\n── Q3: AlphaFold protein design (Q2 had PDB data entries) ──");
    results.push(await runTest(
      "Online: AlphaFold protein design",
      "How has AlphaFold2 impacted de novo protein design and drug discovery?",
      "online",
    ));
  }

  // ── Hybrid test ──
  if (modeFilter === "all" || modeFilter === "hybrid") {
    console.log("\n═══ Hybrid ═══\n");

    console.log("── Q4: RAG for QA ──");
    results.push(await runTest(
      "Hybrid: RAG advances",
      "What are the latest advances in retrieval augmented generation for question answering?",
      "hybrid",
      { minYear: 2024 },
    ));
  }

  // ── Local tests ──
  if ((modeFilter === "all" || modeFilter === "local") && workCount > 0) {
    console.log("\n═══ Local ═══\n");

    console.log("── Q5: Local retrieval ──");
    results.push(await runTest(
      "Local: deep learning challenges",
      "What are the main challenges in deep learning?",
      "local",
    ));
  }

  // ── Summary ──
  console.log("\n╔══════════════════════════════════════════════════════════════╗");
  console.log("║  Summary                                                     ║");
  console.log("╚══════════════════════════════════════════════════════════════╝\n");

  for (const r of results) {
    const icon = r.passed ? "✅" : "❌";
    const t = (r.durationMs / 1000).toFixed(1);
    console.log(`${icon} ${r.name} (${r.mode}) — ${t}s, ${r.evidenceCount} evidence, ${r.answerLength} chars`);
    if (r.passed && Object.keys(r.timings).length > 0) {
      const parts = Object.entries(r.timings)
        .filter(([k]) => k !== "total")
        .map(([k, v]) => `${k}=${(v / 1000).toFixed(1)}s`);
      console.log(`   Timings: ${parts.join(", ")}`);
    }
    if (r.passed) {
      console.log(`   Answer: "${r.answerSnippet.slice(0, 100)}..."`);
    }
    if (!r.passed) {
      console.log(`   Error: ${r.error?.slice(0, 150)}`);
    }
    console.log("");
  }

  // SLO check
  console.log("── SLO Check ──");
  for (const r of results.filter((r) => r.passed)) {
    const slo = r.mode === "local" ? 30 : 60;
    const t = r.durationMs / 1000;
    const icon = t <= slo ? "✅" : "⚠️ OVER";
    console.log(`  ${icon} ${r.name}: ${t.toFixed(1)}s (SLO ≤${slo}s)`);
  }

  // Provider health (from console logs captured during online tests)
  const onlineResults = results.filter((r) => r.mode !== "local" && r.providerEvents.length > 0);
  if (onlineResults.length > 0) {
    console.log("\n── Provider Events ──");
    for (const r of onlineResults) {
      console.log(`  ${r.name}:`);
      for (const e of r.providerEvents) {
        console.log(`    ${e.slice(0, 120)}`);
      }
    }
  }

  const failed = results.filter((r) => !r.passed).length;
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
