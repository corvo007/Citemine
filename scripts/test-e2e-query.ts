/**
 * End-to-End Query Pipeline Test
 *
 * Tests the full pipeline: planning → retrieval → rerank → evidence → answer
 * across local / online / hybrid modes with various filter combinations.
 *
 * Prerequisites:
 *   - vLLM Embedding (:8080) and Reranker (:8081) running
 *   - LLM API keys configured in settings
 *   - Some papers already ingested in local DB (for local/hybrid tests)
 *
 * Usage: npx tsx scripts/test-e2e-query.ts
 */

import { executeQuery, type SseWriter } from "@/Services/Query/QueryExecutor";
import { getSettings } from "@/Services/Settings";
import { preflightCheck } from "@/Services/Preflight";
import type { QueryFilters, SseEventType } from "@/Types/Query";
import { sqlite } from "@/DB/Client";

// ── Test infrastructure ──

interface TestResult {
  name: string;
  passed: boolean;
  durationMs: number;
  timings: Record<string, number>;
  evidenceCount: number;
  answerLength: number;
  answerSnippet: string;
  error?: string;
}

const results: TestResult[] = [];

async function runTest(
  name: string,
  question: string,
  searchMode: "local" | "online" | "hybrid",
  filters?: QueryFilters,
  customPrompt?: string,
): Promise<void> {
  const queryId = `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const start = Date.now();

  const events: Array<{ event: SseEventType; data: unknown }> = [];
  const write: SseWriter = (event, data) => {
    events.push({ event, data });
    // Live progress output
    if (event === "status") {
      const d = data as { step: string; detail: string; elapsedMs: number };
      process.stdout.write(`    [${(d.elapsedMs / 1000).toFixed(1)}s] ${d.step}: ${d.detail}\n`);
    }
  };

  try {
    await executeQuery(queryId, question, searchMode, filters, customPrompt, write);
    const durationMs = Date.now() - start;

    const evidenceEvents = events.filter((e) => e.event === "evidence");
    const answerEvent = events.find((e) => e.event === "answer");
    const answerText = answerEvent !== undefined ? (answerEvent.data as { text: string }).text : "";

    // Extract timings from DB
    const row = sqlite
      .prepare("SELECT timings FROM queries WHERE id = ?")
      .get(queryId) as { timings: string | null } | undefined;
    const timings = row?.timings !== null && row?.timings !== undefined
      ? (JSON.parse(row.timings) as Record<string, number>)
      : {};

    results.push({
      name,
      passed: true,
      durationMs,
      timings,
      evidenceCount: evidenceEvents.length,
      answerLength: answerText.length,
      answerSnippet: answerText.slice(0, 200),
    });

    console.log(`  ✓ ${name} (${(durationMs / 1000).toFixed(1)}s)`);
    console.log(`    Evidence: ${evidenceEvents.length} items | Answer: ${answerText.length} chars`);
    if (Object.keys(timings).length > 0) {
      const parts = Object.entries(timings)
        .filter(([k]) => k !== "total")
        .map(([k, v]) => `${k}=${(v / 1000).toFixed(1)}s`);
      console.log(`    Timings: ${parts.join(", ")}`);
    }
    console.log(`    Snippet: "${answerText.slice(0, 120).replace(/\n/g, " ")}..."`);
  } catch (err) {
    const durationMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    results.push({
      name,
      passed: false,
      durationMs,
      timings: {},
      evidenceCount: 0,
      answerLength: 0,
      answerSnippet: "",
      error: message,
    });
    console.log(`  ✗ ${name} (${(durationMs / 1000).toFixed(1)}s)`);
    console.log(`    Error: ${message.slice(0, 200)}`);
  }
}

// ── Preflight ──

function checkPreflight(): boolean {
  const settings = getSettings();
  const modes: Array<"local" | "online" | "hybrid"> = ["local", "online", "hybrid"];
  const available: string[] = [];

  for (const mode of modes) {
    try {
      preflightCheck(settings, mode);
      available.push(mode);
    } catch (err) {
      console.log(`  ⚠ ${mode} mode unavailable: ${(err as Error).message.slice(0, 100)}`);
    }
  }

  console.log(`  Available modes: ${available.join(", ") || "NONE"}`);

  // Check local DB
  const workCount = (sqlite.prepare("SELECT COUNT(*) as c FROM works").get() as { c: number }).c;
  const chunkCount = (sqlite.prepare("SELECT COUNT(*) as c FROM retrieval_views").get() as { c: number }).c;
  console.log(`  Local DB: ${workCount} papers, ${chunkCount} chunks`);

  return available.length > 0;
}

// ── Main ──

async function main(): Promise<void> {
  console.log("╔══════════════════════════════════════════════════╗");
  console.log("║  End-to-End Query Pipeline Test                 ║");
  console.log("╚══════════════════════════════════════════════════╝");

  console.log("\n── Preflight ──");
  if (!checkPreflight()) {
    console.log("No modes available. Check settings and services.");
    process.exit(1);
  }

  const settings = getSettings();
  const localOk = (() => { try { preflightCheck(settings, "local"); return true; } catch { return false; } })();
  const onlineOk = (() => { try { preflightCheck(settings, "online"); return true; } catch { return false; } })();
  const hybridOk = (() => { try { preflightCheck(settings, "hybrid"); return true; } catch { return false; } })();

  // ── Test 1: Local — basic question ──
  if (localOk) {
    console.log("\n── Test 1: Local — basic question ──");
    await runTest(
      "Local: deep learning survey",
      "What are the main challenges in deep learning?",
      "local",
    );
  }

  // ── Test 2: Local — with year filter ──
  if (localOk) {
    console.log("\n── Test 2: Local — year filter (2023+) ──");
    await runTest(
      "Local: LLM survey (2023+)",
      "What are the capabilities of large language models?",
      "local",
      { minYear: 2023 },
    );
  }

  // ── Test 3: Local — with custom prompt (Chinese) ──
  if (localOk) {
    console.log("\n── Test 3: Local — custom prompt (Chinese output) ──");
    await runTest(
      "Local: AI in healthcare (中文回答)",
      "What is the role of AI in healthcare?",
      "local",
      undefined,
      "请用中文回答，重点关注临床应用方面的进展。",
    );
  }

  // ── Test 4: Local — with quality filter (implied in question) ──
  if (localOk) {
    console.log("\n── Test 4: Local — quality filter via planner ──");
    await runTest(
      "Local: tabular data (只看顶刊, planner extracted)",
      "tabular data的基础模型有哪些最新进展，只看顶刊",
      "local",
    );
  }

  // ── Test 5: Online — fresh topic ──
  if (onlineOk) {
    console.log("\n── Test 5: Online — fresh topic ──");
    await runTest(
      "Online: retrieval augmented generation",
      "What are the latest advances in retrieval augmented generation for question answering?",
      "online",
      { minYear: 2024 },
    );
  }

  // ── Test 6: Hybrid — combine local + online ──
  if (hybridOk) {
    console.log("\n── Test 6: Hybrid — deep learning applications ──");
    await runTest(
      "Hybrid: deep learning in scientific discovery",
      "How is deep learning being applied to scientific discovery?",
      "hybrid",
    );
  }

  // ── Test 7: Online — with quality filter ──
  if (onlineOk) {
    console.log("\n── Test 7: Online — quality filter (tier ≤ 2) ──");
    await runTest(
      "Online: transformer architecture (high quality only)",
      "What are the key innovations in transformer architecture design?",
      "online",
      { minSourceQuality: 2, minYear: 2023 },
    );
  }

  // ── Summary ──
  console.log("\n══════════════════════════════════════════════════");
  console.log("  Summary");
  console.log("══════════════════════════════════════════════════");

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`  Result: ${passed} passed, ${failed} failed\n`);

  // Timing analysis
  console.log("  ┌─────────────────────────────────────────────────────────────────────────┐");
  console.log("  │ Test                                  │ Total  │ Plan │ Retr │ Rerank│ LLM │");
  console.log("  ├─────────────────────────────────────────────────────────────────────────┤");
  for (const r of results) {
    const name = r.name.slice(0, 38).padEnd(38);
    const total = r.passed ? `${(r.durationMs / 1000).toFixed(1)}s`.padStart(6) : "FAIL".padStart(6);
    const plan = r.timings["planning"] !== undefined ? `${(r.timings["planning"] / 1000).toFixed(1)}s`.padStart(5) : "  —  ";
    const retr = (r.timings["retrieval"] ?? r.timings["retrieval_expanded"] ?? r.timings["online_search"]) !== undefined
      ? `${(((r.timings["retrieval"] ?? 0) + (r.timings["online_search"] ?? 0) + (r.timings["retrieval_expanded"] ?? 0)) / 1000).toFixed(1)}s`.padStart(5)
      : "  —  ";
    const rerank = r.timings["reranking"] !== undefined ? `${(r.timings["reranking"] / 1000).toFixed(1)}s`.padStart(6) : "  —   ";
    const llm = r.timings["answering"] !== undefined ? `${(r.timings["answering"] / 1000).toFixed(1)}s`.padStart(5) : "  —  ";
    console.log(`  │ ${name}│${total} │${plan} │${retr} │${rerank}│${llm} │`);
  }
  console.log("  └─────────────────────────────────────────────────────────────────────────┘");

  // SLO check
  console.log("\n  SLO Check:");
  for (const r of results) {
    if (!r.passed) continue;
    const total = r.durationMs / 1000;
    const isLocal = r.name.startsWith("Local");
    const slo = isLocal ? 30 : 60;
    const status = total <= slo ? "✓" : "✗ OVER";
    console.log(`    ${status} ${r.name}: ${total.toFixed(1)}s (SLO: ≤${slo}s)`);
  }

  // Failures
  if (failed > 0) {
    console.log("\n  Failures:");
    for (const r of results.filter((r) => !r.passed)) {
      console.log(`    ✗ ${r.name}: ${r.error}`);
    }
  }

  console.log("");
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
