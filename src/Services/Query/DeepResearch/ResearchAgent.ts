import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { RESEARCH_AGENT_TOOLS, executeTool } from "./Tools";
import {
  researcherTodoOutputSchema,
  type StructuredFinding,
  type ResearchTask,
  type ResearchStatus,
} from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildResearchAgentPrompt } from "./Prompts";
import { TodoState } from "./TodoState";
import { log } from "@/Lib/Logger";

export async function runResearchAgent(
  task: ResearchTask,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
): Promise<ResearchStatus> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_start", { agentId: ctx.agentId, subQuestion: task.subQuestion });

  // Create a fresh TodoState for this agent
  const todoState = new TodoState();
  ctx.todoState = todoState;

  const result = await runAgentLoop({
    systemPrompt: buildResearchAgentPrompt(drConfig.maxStepsPerAgent),
    userMessage: formatTask(task),
    tools: RESEARCH_AGENT_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxStepsPerAgent,
    terminalTools: [],
    executeTool,
  });

  // Primary: extract status from todo completedOutputs + free-text summary
  if (result.todoState != null) {
    const status = extractResearchStatus(task, result.todoState);
    if (status != null) {
      // Use agent's free-text summary if available (richer than concatenated findings)
      if (result.lastResponse?.text != null && result.lastResponse.text.length > 0) {
        status.summary = result.lastResponse.text;
      }
      emit("dr_agent_done", {
        agentId: ctx.agentId,
        papersIngested: status.papersIngested,
        confidence: status.confidence,
        stats: result.stats,
      });
      return status;
    }
  }

  // Fallback: agent didn't use todo properly
  emit("dr_agent_done", { agentId: ctx.agentId, stats: result.stats });
  log.warn({ module: "ResearchAgent" }, `${ctx.agentId} ended with reason=${result.reason}, no valid todo outputs`);
  return fallbackStatus(task, ctx);
}

/** Extract a single ResearchStatus by aggregating all todo item outputs. */
function extractResearchStatus(task: ResearchTask, todoState: TodoState): ResearchStatus | null {
  const completed = todoState.completedOutputs().filter((i) => i.status === "done" && i.output != null);
  if (completed.length === 0) return null;

  // Aggregate across all completed todo items
  const allPaperIds: string[] = [];
  const allFindings: StructuredFinding[] = [];
  const allGaps: string[] = [];
  let worstConfidence: "high" | "medium" | "low" = "high";
  const confidenceOrder = { high: 0, medium: 1, low: 2 } as const;

  for (const item of completed) {
    const parsed = researcherTodoOutputSchema.safeParse(item.output);
    if (!parsed.success) continue;
    allPaperIds.push(...parsed.data.paperIds);
    allFindings.push(...parsed.data.keyFindings);
    allGaps.push(...parsed.data.gaps);
    if (confidenceOrder[parsed.data.confidence] > confidenceOrder[worstConfidence]) {
      worstConfidence = parsed.data.confidence;
    }
  }

  if (allPaperIds.length === 0 && allFindings.length === 0) return null;

  return {
    subQuestion: task.subQuestion,
    papersIngested: allPaperIds.length,
    keyPaperIds: [...new Set(allPaperIds)],
    summary: allFindings.map((f) => f.finding).join("; "),
    confidence: worstConfidence,
    openQuestions: allGaps,
  };
}

function formatTask(task: ResearchTask): string {
  return [
    `## Research Task`,
    `**Sub-question:** ${task.subQuestion}`,
    `**Initial search queries:** ${task.searchQueries.join(", ")}`,
    task.preferredDatabases ? `**Preferred databases:** ${task.preferredDatabases.join(", ")}` : "",
    `\nFollow the Research Protocol in your system prompt.`,
  ]
    .filter(Boolean)
    .join("\n");
}

function fallbackStatus(task: ResearchTask, ctx: ToolContext): ResearchStatus {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_done", { agentId: ctx.agentId, papersIngested: 0, confidence: "low" });
  return {
    subQuestion: task.subQuestion,
    papersIngested: 0,
    keyPaperIds: [],
    summary: "Agent failed to produce structured status",
    confidence: "low",
    openQuestions: [task.subQuestion],
  };
}
