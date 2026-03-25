import {
  chatWithTools,
  type ChatMessage,
  type ToolSpec,
  type ToolCall,
  type LlmToolResponse,
} from "@/Providers/LLMTools";
import type { LlmProvider } from "@/Types/Settings";
import type { SseWriter } from "@/Lib/SSE";
import type { CandidateCache } from "./CandidateCache";
import type { UserInteractionRegistry } from "./UserInteraction";

export interface ToolContext {
  libraryId: string;
  queryId: string;
  agentId: string;
  write: SseWriter;
  signal?: AbortSignal;
  allLibraryIds?: string[];
  candidateCache?: CandidateCache;
  userInteraction?: UserInteractionRegistry;
}

export interface ToolExecutor {
  (call: ToolCall, ctx: ToolContext): Promise<{ result: string; isTerminal: boolean }>;
}

export interface AgentLoopResult {
  messages: ChatMessage[];
  terminalCall?: ToolCall;
  lastResponse?: LlmToolResponse;
  reason: "terminal" | "no_tools" | "max_steps";
}

/**
 * Generic tool-calling agent loop shared by all 4 DR roles.
 *
 * Runs chatWithTools in a loop until:
 * - A terminal tool is called (e.g. report_status, report_evaluation)
 * - The LLM stops calling tools (text-only response)
 * - maxSteps is reached
 */
export async function runAgentLoop(opts: {
  systemPrompt: string;
  userMessage: string;
  tools: ToolSpec[];
  config: LlmProvider;
  ctx: ToolContext;
  maxSteps: number;
  terminalTools: string[];
  executeTool: ToolExecutor;
}): Promise<AgentLoopResult> {
  const { systemPrompt, userMessage, tools, config, ctx, maxSteps, terminalTools, executeTool } = opts;

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userMessage },
  ];

  for (let step = 0; step < maxSteps; step++) {
    if (ctx.signal?.aborted) {
      const err = new Error(`Agent ${ctx.agentId} aborted`);
      err.name = "AbortError";
      throw err;
    }

    const resp = await chatWithTools(messages, tools, config, ctx.signal);
    messages.push({
      role: "assistant",
      content: resp.text,
      toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined,
    });

    // No tool calls → agent finished with text
    if (resp.toolCalls.length === 0) {
      return { messages, lastResponse: resp, reason: "no_tools" };
    }

    // Execute each tool call
    for (const call of resp.toolCalls) {
      let result: string;
      let isTerminal = false;

      try {
        const outcome = await executeTool(call, ctx);
        result = outcome.result;
        isTerminal = outcome.isTerminal;
      } catch (err) {
        // Abort errors must propagate — user cancelled, not a tool failure
        if (ctx.signal?.aborted) throw err;
        // Tool error → feed back to LLM as error message, let agent decide next action
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[AgentLoop] ${ctx.agentId} tool ${call.name} failed: ${message}`);
        result = `ERROR: ${message}. You may retry with different parameters or try a different approach.`;
      }

      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });

      if (isTerminal && terminalTools.includes(call.name)) {
        return { messages, terminalCall: call, lastResponse: resp, reason: "terminal" };
      }
    }
  }

  console.warn(`[AgentLoop] ${ctx.agentId} hit maxSteps=${maxSteps}`);
  return { messages, reason: "max_steps" };
}
