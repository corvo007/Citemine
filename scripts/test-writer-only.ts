import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { readFileSync, writeFileSync } from "node:fs";
import { deepResearchExecute } from "@/Services/Query/DeepResearch/Orchestrator";
import { sqlite } from "@/DB/Client";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { runWriter } from "@/Services/Query/DeepResearch/Writer";
import { deepResearchConfigSchema } from "@/Types/DeepResearch";
import type { EvaluationResult, DeepResearchConfig } from "@/Types/DeepResearch";
import type { SseWriter, SseEventType } from "@/Lib/SSE";
import type { ToolContext } from "@/Services/Query/DeepResearch/AgentLoop";
import { createProgressReporter } from "@/Lib/ProgressReporter";

await initializeDatabase();
registerAllProviders();

// Find the biggest DR library
type LibRow = { library_id: string; c: number };
const libs = sqlite.prepare("SELECT library_id, COUNT(*) as c FROM works WHERE library_id LIKE 'dr-%' GROUP BY library_id ORDER BY c DESC").all() as LibRow[];
if (libs.length === 0) {
  console.error("No DR libraries found. Run a full DR test first.");
  process.exit(1);
}
const drLib = libs[0]!;
console.log(`Using DR library: ${drLib.library_id} (${drLib.c} papers)`);

type EoRow = { c: number };
const eoCount = (sqlite.prepare("SELECT COUNT(*) as c FROM evidence_objects eo JOIN works w ON eo.work_id = w.id WHERE w.library_id = ?").get(drLib.library_id) as EoRow).c;
console.log(`Evidence objects: ${eoCount}`);

// Load DR config and LLM settings
const drConfig = deepResearchConfigSchema.parse(JSON.parse(readFileSync("presets/deep_research.json", "utf-8")));
// Read writer LLM config from DB directly (avoid importing Settings/Repository which triggers mupdf)
type SettingsRow = { payload: string };
const settingsRow = sqlite.prepare("SELECT payload FROM settings WHERE id = 1").get() as SettingsRow | undefined;
if (!settingsRow) { console.error("No settings in DB"); process.exit(1); }
const allSettings = JSON.parse(settingsRow.payload) as { llm: { deepResearch: { writer: { provider: string; baseUrl: string; apiKey: string; model: string; maxTokens: number; temperature: number } } } };
const raw = allSettings.llm.deepResearch.writer;
// Map raw DB format to LlmProvider interface
const writerConfig = { ...raw, modelId: raw.model } as unknown as import("@/Types/Settings").LlmProvider;
console.log(`Writer LLM: ${writerConfig.modelId} @ ${writerConfig.baseUrl}`);

// Fake evaluation result
const evaluation: EvaluationResult = {
  sufficient: true,
  overallAssessment: "Evidence is sufficient to write a comprehensive report on CRISPR-Cas9 delivery methods.",
  conflicts: [],
  subQuestionResults: [{
    subQuestion: "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?",
    covered: true,
    paperCount: drLib.c,
    keyPaperIds: [],
    missingAspects: [],
    unverifiedClaims: [],
  }],
};

const question = process.argv[2] ?? "What are the cardiovascular benefits of GLP-1 receptor agonists in type 2 diabetes?";
const queryId = `writer-test-${Date.now()}`;

const write: SseWriter = (event: SseEventType, data: unknown) => {
  if (event === "dr_writing_outline") {
    const d = data as { sections: Array<{ title: string }> };
    console.log(`Outline: ${d.sections.length} sections`);
    for (const s of d.sections) console.log(`  → ${s.title}`);
  } else if (event === "dr_writing_facts") {
    const d = data as { sections: Array<{ factCount: number; deduplicatedFrom: number }> };
    const total = d.sections.reduce((a, s) => a + s.factCount, 0);
    console.log(`Facts: ${total} extracted`);
  } else if (event === "dr_writing_section") {
    const d = data as { title: string };
    console.log(`Writing: ${d.title}`);
  } else if (event === "dr_evidence_audit") {
    const d = data as { coverageRatio: number; citedPapers: number; totalPapers: number };
    console.log(`Audit: ${d.citedPapers}/${d.totalPapers} papers cited (${(d.coverageRatio * 100).toFixed(0)}%)`);
  } else if (event === "answer") {
    const d = data as { text: string };
    console.log(`\nAnswer: ${d.text.length} chars`);
  } else if (event === "dr_agent_tool") {
    const d = data as { agentId: string; tool: string; detail?: string };
    console.log(`[writer] 🔧 ${d.tool} ${(d.detail ?? "").slice(0, 100)}`);
  } else if (event === "error") {
    console.error("Error:", data);
  }
};

const ctx: ToolContext = {
  libraryId: drLib.library_id,
  queryId,
  agentId: "writer",
  write,
  progress: createProgressReporter(write),
  allLibraryIds: [drLib.library_id],
};

console.log("\nRunning Writer...\n");
try {
  const report = await runWriter(question, evaluation, writerConfig, ctx, drConfig);
  console.log("\n=== SUCCESS ===");
  console.log(`Report: ${report.length} chars`);
  writeFileSync("data/test-writer-report.md", report, "utf-8");
  console.log("Saved to data/test-writer-report.md");
} catch (err) {
  console.error("\n=== CRASH ===");
  console.error((err as Error).message);
  console.error((err as Error).stack);
  process.exit(1);
}
