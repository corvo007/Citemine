/**
 * Quick search intent classification + answer quality test.
 * Uses existing DR libraries (with ingested papers) to test different query types.
 */
import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { localRetrieval } from "@/Services/Query/LocalRetrieval";
import { rerank } from "@/Services/Query/Reranker";
import { fuseCandidates, bestViewPerObject } from "@/Lib/CandidateFusion";
import { loadDocMetadata } from "@/Services/Query/EvidenceBuilder";
import { buildSystemPrompt, buildUserPrompt } from "@/Services/Query/AnswerPrompt";
import { streamChat } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { db } from "@/DB/Client";
import { libraries, works, libraryWorks } from "@/DB/Schema";
import { desc, sql } from "drizzle-orm";

await initializeDatabase();
registerAllProviders();

const settings = getSettings();

// Find the largest DR library
const largestLib = db
  .select({ id: libraries.id, name: libraries.displayName, count: sql<number>`count(${works.id})` })
  .from(libraries)
  .leftJoin(libraryWorks, eq(libraryWorks.libraryId, libraries.id))
  .leftJoin(works, eq(works.id, libraryWorks.workId))
  .groupBy(libraries.id)
  .orderBy(desc(sql`count(${works.id})`))
  .limit(1)
  .get();

if (largestLib == null || largestLib.count === 0) {
  console.error("No library with papers found. Run DR E2E test first.");
  process.exit(1);
}

const libraryId = largestLib.id;
console.log(`Using library: ${largestLib.name} (${largestLib.count} papers)\n`);

// Test queries covering different intents
const testQueries = [
  // Factual (should be concise)
  { q: "What is the half-life of semaglutide?", expectedIntent: "factual" },
  { q: "司美格鲁肽的半衰期是多少？", expectedIntent: "factual" },

  // Comparison (should include table)
  { q: "Compare cardiovascular outcomes of GLP-1 RA vs SGLT2 inhibitors", expectedIntent: "comparison" },
  { q: "司美格鲁肽和利拉鲁肽的减重效果对比", expectedIntent: "comparison" },

  // Mechanism (should explain step-by-step)
  { q: "What is the mechanism of GLP-1 receptor agonists in reducing cardiovascular risk?", expectedIntent: "mechanism" },

  // Survey/review (should be thematic)
  { q: "GLP-1受体激动剂在2型糖尿病管理中的最新进展", expectedIntent: "survey" },

  // Controversy
  { q: "Is there a link between GLP-1 RA and thyroid cancer risk?", expectedIntent: "controversy" },
];

const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

for (const test of testQueries) {
  console.log(`${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}`);
  console.log(`${BOLD}Q:${RESET} ${test.q}`);
  console.log(`${DIM}Expected intent: ${test.expectedIntent}${RESET}`);

  // ① Plan
  const plan = await planQuery(test.q, settings.llm.planner);
  const intentMatch = plan.queryIntent === test.expectedIntent;
  console.log(
    `${intentMatch ? GREEN : RED}Intent: ${plan.queryIntent}${intentMatch ? " ✓" : ` ✗ (expected ${test.expectedIntent})`}${RESET}`,
  );
  console.log(`${DIM}Rewrites: ${plan.rewrites.join("; ")}${RESET}`);

  // ② Retrieve
  const candidates = await localRetrieval(plan, { libraryIds: [libraryId], topK: 20 });
  if (candidates.length === 0) {
    console.log(`${RED}No evidence found — skipping${RESET}\n`);
    continue;
  }

  // ③ Rerank + fuse
  const deduped = bestViewPerObject(candidates);
  const reranked = await rerank(test.q, deduped);
  const topK = fuseCandidates(reranked);

  console.log(`${DIM}Evidence: ${topK.length} chunks from ${new Set(topK.map((c) => c.workId)).size} papers${RESET}`);

  // ④ Generate answer
  const docMeta = loadDocMetadata(topK);
  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt(topK, plan, docMeta);

  let answer = "";
  for await (const delta of streamChat(systemPrompt, userPrompt, settings.llm.answer)) {
    answer += delta;
  }

  // ⑤ Analyze answer
  // CJK-aware word count
  const cjkChars = answer.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkChars?.length ?? 0;
  const nonCjk = answer.replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/g, " ");
  const wordCount = cjkCount + nonCjk.split(/\s+/).filter((w) => w.length > 0).length;
  // Citation formats: [ctx-UUID] (quick search) or [ctx-hex] (DR) or [meta-N]
  const hasCitations = /\[ctx-[a-f0-9-]+\]|\[meta-\d+\]/.test(answer);
  const hasTable = /^\|.*\|.*\|/m.test(answer);
  const hasHeadings = /^###? /m.test(answer);

  console.log(`${CYAN}Answer (${wordCount} words):${RESET}`);
  console.log(answer.slice(0, 500) + (answer.length > 500 ? "..." : ""));
  console.log();

  // Quality checks per intent
  const checks: Array<{ name: string; pass: boolean }> = [
    { name: "Has citations", pass: hasCitations },
  ];

  if (test.expectedIntent === "factual") {
    checks.push({ name: "Concise (< 300 words)", pass: wordCount < 300 });
    checks.push({ name: "No headings (direct answer)", pass: !hasHeadings });
  }
  if (test.expectedIntent === "comparison") {
    checks.push({ name: "Has comparison table", pass: hasTable });
  }
  if (test.expectedIntent === "survey") {
    checks.push({ name: "Has thematic headings", pass: hasHeadings });
    checks.push({ name: "Longer (> 300 words)", pass: wordCount > 300 });
  }
  if (test.expectedIntent === "mechanism") {
    checks.push({ name: "Has step/process structure", pass: /\d+[\.\)]/m.test(answer) || hasHeadings });
  }
  if (test.expectedIntent === "controversy") {
    checks.push({ name: "Discusses both sides", pass: /against|however|contrast|但|然而|争议/i.test(answer) });
  }

  for (const c of checks) {
    console.log(`  ${c.pass ? GREEN + "✓" : RED + "✗"}${RESET} ${c.name}`);
  }
  console.log();
}
