import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { EVALUATOR_TOOLS, executeTool } from "./Tools";
import { evaluationResultSchema, type EvaluationResult, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildEvaluatorPrompt } from "./Prompts";
import { jsonrepair } from "jsonrepair";

export async function runEvaluator(
  question: string,
  agentStatuses: ResearchStatus[],
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
): Promise<EvaluationResult> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "evaluating" });

  const result = await runAgentLoop({
    systemPrompt: buildEvaluatorPrompt(),
    userMessage: formatEvaluatorTask(question, agentStatuses),
    tools: EVALUATOR_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxEvaluatorSteps,
    terminalTools: ["report_evaluation"],
    executeTool,
  });

  if (result.terminalCall != null) {
    const parsed = evaluationResultSchema.safeParse(JSON.parse(jsonrepair(result.terminalCall.arguments)));
    if (parsed.success) {
      emit("dr_evaluation", {
        sufficient: parsed.data.sufficient,
        gaps: parsed.data.gaps.map((g) => g.subQuestion),
        conflictCount: parsed.data.conflicts.length,
      });
      return parsed.data;
    }
  }

  // Fail-safe: treat as insufficient (triggers re-search)
  console.warn("[Evaluator] Did not produce structured evaluation, treating as insufficient");
  return {
    sufficient: false,
    coverage: {},
    gaps: [{ subQuestion: question, reason: "Evaluator did not complete assessment" }],
    conflicts: [],
    overallAssessment: "Evaluation incomplete",
  };
}

function formatEvaluatorTask(question: string, statuses: ResearchStatus[]): string {
  const parts = [`# Research Question\n${question}\n`, `# Research Agent Reports\n`];
  for (const s of statuses) {
    parts.push(`## ${s.subQuestion}`);
    parts.push(`Papers ingested: ${s.papersIngested}, Confidence: ${s.confidence}`);
    parts.push(`Summary: ${s.summary}`);
    if (s.openQuestions.length > 0) parts.push(`Open questions: ${s.openQuestions.join("; ")}`);
    parts.push("");
  }
  parts.push(`# Your Task`);
  parts.push(`1. Use get_corpus_overview to see the full library state`);
  parts.push(`2. Use search_library for each sub-question to verify coverage independently`);
  parts.push(`3. Use get_paper_details to check quality of key papers`);
  parts.push(`4. Use remove_paper to delete irrelevant or low-quality papers`);
  parts.push(`5. Call report_evaluation with your assessment`);
  return parts.join("\n");
}
