import "dotenv/config";
import { deepResearchExecute } from "@/Services/Query/DeepResearch/Orchestrator";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { db, sqlite } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import type { SseWriter, SseEventType } from "@/Lib/SSE";

await initializeDatabase();
registerAllProviders();

const question =
  process.argv[2] ??
  "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?";

const queryId = `dr-test-${Date.now()}`;
console.log(`\n╔══════════════════════════════════════════════════════════════╗`);
console.log(`║  Deep Research E2E Test                                     ║`);
console.log(`╚══════════════════════════════════════════════════════════════╝\n`);
console.log(`Question: ${question}`);
console.log(`Query ID: ${queryId}\n`);

db.insert(queries)
  .values({ id: queryId, question, searchMode: "deep_research", libraryId: "default", status: "queued" })
  .run();

const events: Array<{ event: SseEventType; data: unknown; ts: number }> = [];
const start = Date.now();

const write: SseWriter = (event, data) => {
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  events.push({ event, data, ts: Date.now() - start });

  if (event === "dr_library_created") {
    const d = data as { libraryId: string };
    console.log(`[${elapsed}s] DR Library created: ${d.libraryId}`);
  } else if (event === "dr_decomposed") {
    const d = data as { subQuestions: string[] };
    console.log(`[${elapsed}s] Decomposed into ${d.subQuestions.length} sub-questions:`);
    for (const sq of d.subQuestions) console.log(`  - ${typeof sq === "string" ? sq : (sq as { subQuestion: string }).subQuestion}`);
  } else if (event === "dr_progress") {
    const d = data as Record<string, unknown>;
    console.log(`[${elapsed}s] Progress: ${JSON.stringify(d)}`);
  } else if (event === "dr_agent_tool_call") {
    const d = data as { agentId: string; tool: string; args: unknown };
    const argsStr = JSON.stringify(d.args).slice(0, 120);
    console.log(`[${elapsed}s] [${d.agentId}] tool: ${d.tool}(${argsStr})`);
  } else if (event === "dr_agent_tool_result") {
    const d = data as { agentId: string; tool: string; result: string };
    console.log(`[${elapsed}s] [${d.agentId}] result: ${d.tool} → ${d.result.slice(0, 150)}`);
  } else if (event === "status") {
    const d = data as { step: string; detail: unknown };
    const detail = typeof d.detail === "object" ? JSON.stringify(d.detail).slice(0, 100) : String(d.detail).slice(0, 100);
    console.log(`[${elapsed}s] status: ${d.step}: ${detail}`);
  } else if (event === "progress") {
    const d = data as { level: string; message: string };
    if (d.level === "stage" || d.level === "request") {
      console.log(`[${elapsed}s] [${d.level}] ${d.message}`);
    }
  } else if (event === "answer_delta") {
    const d = data as { text: string };
    process.stdout.write(d.text);
  } else if (event === "answer") {
    process.stdout.write("\n"); // end the streaming block
    const d = data as { text: string };
    console.log(`[${elapsed}s] ANSWER received (${d.text.length} chars)`);
  } else if (event === "evidence") {
    const d = data as { title?: string };
    console.log(`[${elapsed}s] evidence: ${d.title?.slice(0, 80) ?? "?"}`);
  } else {
    console.log(`[${elapsed}s] ${event}: ${JSON.stringify(data).slice(0, 150)}`);
  }
};

try {
  await deepResearchExecute(queryId, question, undefined, write, undefined);
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);

  // Summary
  console.log(`\n══════════════════════════════════════════════════════════════`);
  console.log(`  DEEP RESEARCH COMPLETE — ${elapsed}s`);
  console.log(`══════════════════════════════════════════════════════════════\n`);

  const drEvents = events.filter((e) => e.event.startsWith("dr_"));
  const toolCalls = events.filter((e) => e.event === "dr_agent_tool");
  const evidenceEvents = events.filter((e) => e.event === "evidence");
  const answerEvent = events.find((e) => e.event === "answer");
  const answerText = answerEvent != null ? (answerEvent.data as { text: string }).text : "";
  const citationMatches = answerText.match(/\[ctx-[^\]]+\]/g);
  const citationCount = citationMatches != null ? new Set(citationMatches).size : 0;

  // Check DR library
  const drLibRow = sqlite
    .prepare("SELECT COUNT(*) as c FROM works WHERE library_id = ?")
    .get(`dr-${queryId}`) as { c: number } | undefined;

  console.log(`  DR Library papers: ${drLibRow?.c ?? 0}`);
  console.log(`  Tool calls: ${toolCalls.length}`);
  console.log(`  Evidence: ${evidenceEvents.length}`);
  console.log(`  Answer: ${answerText.length} chars, ${citationCount} [ctx-N] citations`);
  console.log(`  DR events: ${drEvents.length}`);

  // Assertions
  const failures: string[] = [];
  if ((drLibRow?.c ?? 0) < 5) failures.push(`DR library too small: ${drLibRow?.c ?? 0} papers (expected >= 5)`);
  if (answerText.length < 1000) failures.push(`Answer too short: ${answerText.length} chars (expected >= 1000)`);
  if (toolCalls.length < 3) failures.push(`Too few tool calls: ${toolCalls.length} (expected >= 3)`);

  if (failures.length > 0) {
    console.log(`\n  FAILURES:`);
    for (const f of failures) console.log(`    ✗ ${f}`);
    process.exit(1);
  } else {
    console.log(`\n  ✓ ALL CHECKS PASSED`);
  }
} catch (err) {
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.error(`\n  ✗ CRASHED after ${elapsed}s: ${(err as Error).message}`);
  console.error((err as Error).stack);
  process.exit(1);
}
