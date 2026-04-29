import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { RESEARCH_AGENT_TOOLS, executeTool } from "./Tools";
import { type ResearchTask, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildResearchAgentPrompt } from "./Prompts";
import { TodoState } from "./TodoState";
import { getLibraryWorkCount } from "@/Services/Library/PaperRepository";

export async function runResearchAgent(
  task: ResearchTask,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
  coordinatorContext?: string,
): Promise<ResearchStatus> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_start", { agentId: ctx.agentId, subQuestion: task.subQuestion });

  const todoState = new TodoState();
  ctx.todoState = todoState;

  const taskMsg = formatTask(task);
  const userMessage =
    coordinatorContext != null && coordinatorContext.length > 100
      ? `${taskMsg}\n\n## Coordinator's Landscape Analysis\n${coordinatorContext}`
      : taskMsg;

  const result = await runAgentLoop({
    systemPrompt: buildResearchAgentPrompt(drConfig.maxStepsPerAgent),
    userMessage,
    tools: RESEARCH_AGENT_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxStepsPerAgent,
    terminalTools: [],
    executeTool,
  });

  const summary = result.lastResponse?.text ?? "";
  const papersIngested = getLibraryWorkCount(ctx.libraryId);

  emit("dr_agent_done", { agentId: ctx.agentId, papersIngested, stats: result.stats });

  return {
    subQuestion: task.subQuestion,
    papersIngested,
    keyPaperIds: [],
    summary,
    confidence: summary.length > 500 ? "high" : summary.length > 100 ? "medium" : "low",
    openQuestions: [],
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
