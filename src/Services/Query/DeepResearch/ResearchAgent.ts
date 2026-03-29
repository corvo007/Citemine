import { runAgentLoop, type ToolContext } from "./AgentLoop";
import { chatWithTools, type ChatMessage } from "@/Providers/LLMTools";
import { RESEARCH_AGENT_TOOLS, executeTool } from "./Tools";
import { researchStatusSchema, type ResearchTask, type ResearchStatus } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import type { DeepResearchConfig } from "@/Types/DeepResearch";
import { buildResearchAgentPrompt } from "./Prompts";
import { jsonrepair } from "jsonrepair";

export async function runResearchAgent(
  task: ResearchTask,
  config: LlmProvider,
  ctx: ToolContext,
  drConfig: DeepResearchConfig,
): Promise<ResearchStatus> {
  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_start", { agentId: ctx.agentId, subQuestion: task.subQuestion });

  const result = await runAgentLoop({
    systemPrompt: buildResearchAgentPrompt(drConfig.maxStepsPerAgent),
    userMessage: formatTask(task),
    tools: RESEARCH_AGENT_TOOLS,
    config,
    ctx,
    maxSteps: drConfig.maxStepsPerAgent,
    terminalTools: ["report_status"],
    executeTool,
  });

  // Extract status from terminal call
  if (result.terminalCall != null) {
    const parsed = researchStatusSchema.safeParse(JSON.parse(jsonrepair(result.terminalCall.arguments)));
    if (parsed.success) {
      emit("dr_agent_done", {
        agentId: ctx.agentId,
        papersIngested: parsed.data.papersIngested,
        confidence: parsed.data.confidence,
      });
      return parsed.data;
    }
  }

  // Agent didn't produce structured status — force report
  if (result.reason === "no_tools" || result.reason === "max_steps") {
    console.warn(`[ResearchAgent] ${ctx.agentId} ended with reason=${result.reason}, forcing report`);
    return forceReport(task, result.messages, config, ctx);
  }

  return fallbackStatus(task, ctx);
}

function formatTask(task: ResearchTask): string {
  return [
    `## Research Task`,
    `**Sub-question:** ${task.subQuestion}`,
    `**Initial search queries:** ${task.searchQueries.join(", ")}`,
    task.preferredDatabases ? `**Preferred databases:** ${task.preferredDatabases.join(", ")}` : "",
    `\nFollow the Research Protocol: search_library → search_online → ingest_papers → search_library → report_status.`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function forceReport(
  task: ResearchTask,
  messages: ChatMessage[],
  config: LlmProvider,
  ctx: ToolContext,
): Promise<ResearchStatus> {
  messages.push({
    role: "user",
    content: "You must now call report_status with whatever you have found so far. Do not search further.",
  });

  const resp = await chatWithTools(messages, RESEARCH_AGENT_TOOLS, config, ctx.signal);
  const statusCall = resp.toolCalls.find((c) => c.name === "report_status");

  if (statusCall != null) {
    const parsed = researchStatusSchema.safeParse(JSON.parse(jsonrepair(statusCall.arguments)));
    if (parsed.success) {
      const emit = ctx.emitDrEvent ?? ctx.write;
      emit("dr_agent_done", {
        agentId: ctx.agentId,
        papersIngested: parsed.data.papersIngested,
        confidence: parsed.data.confidence,
      });
      return parsed.data;
    }
  }

  return fallbackStatus(task, ctx);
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
    openQuestions: ["Agent timeout"],
  };
}
