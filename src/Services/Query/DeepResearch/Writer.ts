import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { WRITER_TOOLS, executeTool } from "./Tools";
import type { EvaluationResult, DeepResearchConfig } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import { buildWriterPrompt } from "./Prompts";
import { streamChatWithHistory } from "@/Providers/LLM";

/**
 * Writer agent: two-phase approach for real streaming output.
 *
 * Phase 1 (tool-calling): Use retrieve + get_paper_details to gather evidence.
 * Phase 2 (streaming): Switch to streamChatWithHistory for the final report.
 */
export async function runWriter(
  question: string,
  evaluation: EvaluationResult,
  config: LlmProvider,
  ctx: ToolContext,
  write: SseWriter,
  drConfig: DeepResearchConfig,
  signal?: AbortSignal,
): Promise<string> {
  write("dr_progress", { phase: "writing" });

  // Phase 1: Tool-calling to gather evidence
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

  // Phase 2: Stream the final report
  // Append instruction to write the report now
  const messages = loopResult.messages;
  messages.push({
    role: "user",
    content:
      "You have gathered all the evidence you need. Now write the complete research report following the structure in your system prompt. Output ONLY the Markdown report, no tool calls.",
  });

  let fullAnswer = "";
  for await (const delta of streamChatWithHistory(messages, config, signal)) {
    fullAnswer += delta;
    write("answer_delta", { text: delta });
  }

  write("answer", { text: fullAnswer });
  return fullAnswer;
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
  parts.push(`2. Use retrieve with targeted queries to gather evidence for each section`);
  parts.push(`3. Use retrieve with paperIds (no query) to read key papers in full when needed`);
  parts.push(`4. Use get_paper_details for citation metadata (authors, journal, DOI, year)`);
  parts.push(`5. When you have enough evidence, stop calling tools — the system will then ask you to write the report`);

  return parts.join("\n");
}
