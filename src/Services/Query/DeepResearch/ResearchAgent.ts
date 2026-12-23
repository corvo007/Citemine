import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { RESEARCH_AGENT_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { type ResearchTask, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildResearchAgentPrompt, buildResearchSummaryPrompt } from "./Prompts";
import { domainSourcesInPlay, mergeDomainSourceScopes, type DomainSourceScope } from "./SourceActivity";
import { TodoState } from "./TodoState";
import type { CitedPaper } from "@/Types/Library";
import { formatCitedPapers } from "@/Lib/Query/PaperMentions";

export async function runResearchAgent(
  task: ResearchTask,
  config: LlmProvider,
  /** A researcher always works for a DR run, which has its own collection. */
  ctx: ToolContext & { libraryId: string },
  drConfig: DeepResearchConfig,
  domainSources: DomainSourceScope,
  coordinatorContext?: string,
  /** Papers the question cites with @; the round's researchers share this block. */
  citedPapers: CitedPaper[] = [],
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
  const shared = [
    coordinatorContext != null && coordinatorContext.length > 100
      ? `## Coordinator's Landscape Analysis\n${coordinatorContext}`
      : null,
    citedPapers.length > 0
      ? `## Papers the user cited\nThe question cites these papers with @. Read the ones that bear on your sub-question with read_paper before searching further, and use what they report.\n${formatCitedPapers(citedPapers)}`
      : null,
  ].filter((part) => part != null);
  const userMessage = [...shared, taskMsg].join("\n\n");

  const result = await runAgentLoop({
    systemPrompt: buildResearchAgentPrompt(drConfig.maxStepsPerAgent, domainSources),
    userMessage,
    tools: resolveTools(RESEARCH_AGENT_TOOLS),
    config,
    ctx,
    maxSteps: drConfig.maxStepsPerAgent,
    terminalTools: [],
    executeTool,
    summaryPrompt: () =>
      buildResearchSummaryPrompt(
        mergeDomainSourceScopes(domainSources, domainSourcesInPlay("", ctx.evidenceRegistry ?? new Map())),
      ),
  });

  const handoff = result.lastResponse?.text ?? "";
  const stepBudgetUsed = result.reason === "max_steps" && !todoState.isComplete();
  const summary =
    stepBudgetUsed || handoff.length === 0
      ? withRecordedTodoList(handoff, todoState, stepBudgetUsed ? drConfig.maxStepsPerAgent : null)
      : handoff;
  const papersIngested = ingested.size;

  emit("dr_agent_done", { agentId: ctx.agentId, papersIngested, stats: result.stats });

  return { subQuestion: task.subQuestion, papersIngested, summary };
}

/**
 * Whether a handoff is good is for the reader to judge. Code only states what it knows for sure,
 * that the agent ran out of steps or that its handoff came back empty, and attaches the todo list
 * the agent recorded, so its findings reach the evaluator and writer either way
 * (docs/plans/2026-10-24-dr-fix-tracker.md W-21).
 */
function withRecordedTodoList(handoff: string, todoState: TodoState, maxSteps: number | null): string {
  const facts = [
    maxSteps != null ? `This agent used all ${maxSteps} of its steps before its todo list was finished.` : null,
    handoff.length === 0 ? "Its handoff came back empty." : null,
  ].filter((fact): fact is string => fact != null);
  const record = `## Recorded by code\n${facts.join(" ")} The todo list as the agent recorded it, with each finished item's output:\n${todoState.formatRecord()}`;
  return handoff.length > 0 ? `${handoff}\n\n${record}` : record;
}

function formatTask(task: ResearchTask): string {
  return [
    `## Research Task`,
    `**Sub-question:** ${task.subQuestion}`,
    `**Initial search queries:** ${task.searchQueries.join(", ")}`,
    task.preferredDatabases ? `**Preferred databases:** ${task.preferredDatabases.join(", ")}` : "",
    task.minQualityTier != null
      ? `**Minimum journal tier:** ${task.minQualityTier} (1 top, 2 high, 3 medium, 4 low). Pass it to search_online and search_library as filters.minSourceQuality`
      : "",
    `\nFollow the Research Protocol in your system prompt.`,
  ]
    .filter(Boolean)
    .join("\n");
}
