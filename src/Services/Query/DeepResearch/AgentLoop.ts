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

/** Cumulative stats for an agent loop run */
export interface AgentLoopStats {
  steps: number;
  toolCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalDurationMs: number;
  stepTimings: Array<{ step: number; tool: string; durationMs: number; inputTokens: number; outputTokens: number }>;
}

export interface AgentLoopResult {
  messages: ChatMessage[];
  terminalCall?: ToolCall;
  lastResponse?: LlmToolResponse;
  reason: "terminal" | "no_tools" | "max_steps";
  stats: AgentLoopStats;
}

// ── Context compression ─────────────────────────────────────

/** Number of recent tool results to keep in full */
const KEEP_RECENT_RESULTS = 3;
/** Max chars for old tool results (beyond KEEP_RECENT_RESULTS) */
const MAX_OLD_RESULT_CHARS = 300;

/**
 * Compress old tool results in message history to reduce token consumption.
 * Keeps recent N tool results intact, truncates older ones.
 */
function compactMessages(messages: ChatMessage[]): ChatMessage[] {
  // Find indices of tool messages
  const toolIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]!.role === "tool") toolIndices.push(i);
  }

  // Nothing to compact
  if (toolIndices.length <= KEEP_RECENT_RESULTS) return messages;

  const cutoffIdx = toolIndices[toolIndices.length - KEEP_RECENT_RESULTS]!;
  return messages.map((msg, i) => {
    if (msg.role !== "tool" || i >= cutoffIdx) return msg;
    if (msg.content.length <= MAX_OLD_RESULT_CHARS) return msg;
    return {
      ...msg,
      content: msg.content.slice(0, MAX_OLD_RESULT_CHARS) + "\n... [truncated, use tools to re-fetch if needed]",
    };
  });
}

// ── Agent Loop ──────────────────────────────────────────────

/**
 * Generic tool-calling agent loop shared by all 4 DR roles.
 *
 * Runs chatWithTools in a loop until:
 * - A terminal tool is called (e.g. report_status, report_evaluation)
 * - The LLM stops calling tools (text-only response)
 * - maxSteps is reached
 *
 * Features:
 * - Automatic context compression (old tool results truncated)
 * - Token usage + timing tracking per step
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
  const loopStart = Date.now();

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userMessage },
  ];

  const stats: AgentLoopStats = {
    steps: 0,
    toolCalls: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalDurationMs: 0,
    stepTimings: [],
  };

  for (let step = 0; step < maxSteps; step++) {
    if (ctx.signal?.aborted) {
      const err = new Error(`Agent ${ctx.agentId} aborted`);
      err.name = "AbortError";
      throw err;
    }

    const stepStart = Date.now();
    const compacted = compactMessages(messages);
    const resp = await chatWithTools(compacted, tools, config, ctx.signal);

    // Track usage
    stats.steps = step + 1;
    const inputTokens = resp.usage?.inputTokens ?? 0;
    const outputTokens = resp.usage?.outputTokens ?? 0;
    stats.totalInputTokens += inputTokens;
    stats.totalOutputTokens += outputTokens;

    messages.push({
      role: "assistant",
      content: resp.text,
      toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined,
    });

    // No tool calls → agent finished with text
    if (resp.toolCalls.length === 0) {
      stats.totalDurationMs = Date.now() - loopStart;
      stats.stepTimings.push({
        step: step + 1,
        tool: "(text)",
        durationMs: Date.now() - stepStart,
        inputTokens,
        outputTokens,
      });
      logStats(ctx.agentId, stats);
      return { messages, lastResponse: resp, reason: "no_tools", stats };
    }

    // Execute each tool call
    const toolNames: string[] = [];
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

      toolNames.push(call.name);
      stats.toolCalls++;
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });

      if (isTerminal && terminalTools.includes(call.name)) {
        stats.totalDurationMs = Date.now() - loopStart;
        stats.stepTimings.push({
          step: step + 1,
          tool: toolNames.join("+"),
          durationMs: Date.now() - stepStart,
          inputTokens,
          outputTokens,
        });
        logStats(ctx.agentId, stats);
        return { messages, terminalCall: call, lastResponse: resp, reason: "terminal", stats };
      }
    }

    stats.stepTimings.push({
      step: step + 1,
      tool: toolNames.join("+"),
      durationMs: Date.now() - stepStart,
      inputTokens,
      outputTokens,
    });
  }

  stats.totalDurationMs = Date.now() - loopStart;
  console.warn(`[AgentLoop] ${ctx.agentId} hit maxSteps=${maxSteps}`);
  logStats(ctx.agentId, stats);
  return { messages, reason: "max_steps", stats };
}

function logStats(agentId: string, stats: AgentLoopStats): void {
  const totalTokens = stats.totalInputTokens + stats.totalOutputTokens;
  console.log(
    `[AgentLoop] ${agentId} done: ${stats.steps} steps, ${stats.toolCalls} tool calls, ` +
      `${stats.totalInputTokens.toLocaleString()} in + ${stats.totalOutputTokens.toLocaleString()} out = ` +
      `${totalTokens.toLocaleString()} tokens, ${(stats.totalDurationMs / 1000).toFixed(1)}s`,
  );
}
