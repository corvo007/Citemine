import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { RESEARCH_AGENT_TOOLS, executeTool } from "./Tools";
import { type ResearchTask, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildResearchAgentPrompt } from "./Prompts";
import { TodoState } from "./TodoState";

export async function runResearchAgent(
  task: ResearchTask,
  config: LlmProvider,
  /** A researcher always works for a DR run, which has its own collection. */
  ctx: ToolContext & { libraryId: string },
  drConfig: DeepResearchConfig,
  domainSources: boolean,
  coordinatorContext?: string,
): Promise<ResearchStatus> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_start", { agentId: ctx.agentId, subQuestion: task.subQuestion });

  const todoState = new TodoState();
  ctx.todoState = todoState;
  // This agent's own papers: the run's library also holds its siblings' and earlier rounds' papers.
  const ingested = new Set<string>();
  ctx.ingestedPaperIds = ingested;

  // Shared context first, the agent's own task last: every researcher in a round sends the same
  // landscape analysis (45K tokens in round 2), and the prefix cache only matches a common prefix.
  // With the task first, each agent paid for the whole block (docs/research/2026-10-24-dr-cache-round-8.md).
  const taskMsg = formatTask(task);
  const userMessage =
    coordinatorContext != null && coordinatorContext.length > 100
      ? `## Coordinator's Landscape Analysis\n${coordinatorContext}\n\n${taskMsg}`
      : taskMsg;

  const result = await runAgentLoop({
    systemPrompt: buildResearchAgentPrompt(drConfig.maxStepsPerAgent, domainSources),
    userMessage,
    tools: RESEARCH_AGENT_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxStepsPerAgent,
    terminalTools: [],
    executeTool,
  });

  const summary = result.lastResponse?.text ?? "";
  const papersIngested = ingested.size;

  emit("dr_agent_done", { agentId: ctx.agentId, papersIngested, stats: result.stats });

  return {
    subQuestion: task.subQuestion,
    papersIngested,
    summary,
    confidence: summary.length > 500 ? "high" : summary.length > 100 ? "medium" : "low",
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
