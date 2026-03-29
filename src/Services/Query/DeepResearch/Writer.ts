import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, executeTool } from "./Tools";
import type { EvaluationResult, DeepResearchConfig } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import { buildWriterPrompt } from "./Prompts";

/**
 * Writer agent: single-phase — gathers evidence AND writes the report in one AgentLoop.
 *
 * The agent decides when it has enough evidence and outputs the Markdown report
 * as its final text response (no tool calls → AgentLoop exits with reason "no_tools").
 */
export async function runWriter(
  question: string,
  evaluation: EvaluationResult,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  _signal?: AbortSignal,
): Promise<string> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_progress", { phase: "writing" });

  const loopResult = await runAgentLoop({
    systemPrompt: buildWriterPrompt(),
    userMessage: formatWriterTask(question, evaluation),
    tools: WRITER_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxWriterSteps,
    terminalTools: [],
    executeTool,
  });

  // The agent's final text output IS the report
  const report = loopResult.lastResponse?.text ?? "";
  if (report.length < 500) {
    console.warn(`[Writer] Report too short (${report.length} chars), agent may not have written properly`);
  }

  emit("answer_delta", { text: report });
  emit("answer", { text: report });
  ctx.emitDrEvent?.flush();
  return report;
}

function formatWriterTask(question: string, evaluation: EvaluationResult): string {
  const parts = [`# Research Question\n${question}\n`, `# Evaluator Assessment\n${evaluation.overallAssessment}\n`];

  if (evaluation.conflicts.length > 0) {
    parts.push(`# Conflicts to Address`);
    for (const c of evaluation.conflicts) {
      parts.push(
        `- ${c.claim}: supported by [${c.supportingEvidence.join(",")}], contradicted by [${c.contradictingEvidence.join(",")}]`,
      );
    }
    parts.push("");
  }

  parts.push(`# Instructions`);
  parts.push(`1. Use get_corpus_overview to understand what papers are available`);
  parts.push(`2. Use search_library with targeted queries to gather evidence for each planned section`);
  parts.push(`3. Use get_paper_details for citation metadata (authors, journal, DOI, year)`);
  parts.push(
    `4. When you have enough evidence, output the complete Markdown report as your final response (no tool calls)`,
  );

  return parts.join("\n");
}
