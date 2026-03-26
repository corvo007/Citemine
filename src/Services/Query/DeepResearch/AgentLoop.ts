import {
  chatWithTools,
  type ChatMessage,
  type ToolSpec,
  type ToolCall,
  type LlmToolResponse,
  type OnTextChunk,
  type OnReasoningChunk,
} from "@/Providers/LLMTools";
import type { LlmProvider } from "@/Types/Settings";
import { getContextWindow } from "@/Lib/ModelCapabilities";
import type { SseWriter } from "@/Lib/SSE";
import type { ProgressReporter } from "@/Lib/ProgressReporter";
import { compactMessages } from "@/Lib/ContextCompression";
import type { CandidateCache } from "./CandidateCache";
import type { UserInteractionRegistry } from "./UserInteraction";

export interface ToolContext {
  libraryId: string;
  queryId: string;
  agentId: string;
  write: SseWriter;
  progress: ProgressReporter;
  signal?: AbortSignal;
  allLibraryIds?: string[];
  candidateCache?: CandidateCache;
  userInteraction?: UserInteractionRegistry;
  /** LLM config for context summarization (cheap/fast model) */
  summarizer?: LlmProvider;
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
  /** Model's context window size (null if unknown) */
  contextWindow: number | null;
  /** Peak context utilization (0-1, null if contextWindow unknown) */
  peakUtilization: number | null;
  stepTimings: Array<{ step: number; tool: string; durationMs: number; inputTokens: number; outputTokens: number }>;
}

export interface AgentLoopResult {
  messages: ChatMessage[];
  terminalCall?: ToolCall;
  lastResponse?: LlmToolResponse;
  reason: "terminal" | "no_tools" | "max_steps";
  stats: AgentLoopStats;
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
  const contextWindow = await getContextWindow(config.model, config.baseModel);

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
    contextWindow,
    peakUtilization: null,
    stepTimings: [],
  };

  // Duplicate detection: track tool call signatures to prevent loops
  const seenToolCalls = new Set<string>();

  // Token budget hard cap: 80% of context window to prevent runaway agents
  const tokenBudget = contextWindow != null ? Math.floor(contextWindow * 0.8) : null;

  for (let step = 0; step < maxSteps; step++) {
    if (ctx.signal?.aborted) {
      const err = new Error(`Agent ${ctx.agentId} aborted`);
      err.name = "AbortError";
      throw err;
    }

    // Token budget: force agent to output results immediately at 80% utilization
    if (tokenBudget != null && terminalTools.length > 0) {
      const totalTokens = stats.totalInputTokens + stats.totalOutputTokens;
      if (totalTokens > tokenBudget) {
        console.warn(
          `[AgentLoop] ${ctx.agentId} hit token budget (${totalTokens.toLocaleString()} > ${tokenBudget.toLocaleString()}), forcing output`,
        );
        messages.push({
          role: "user",
          content: `SYSTEM: Token budget exceeded. You MUST call ${terminalTools.join(" or ")} NOW with whatever you have found so far. Do not make any other tool calls.`,
        });
        // Allow one more step for the terminal tool call, then bail
        if (step >= maxSteps - 1) {
          stats.totalDurationMs = Date.now() - loopStart;
          logStats(ctx.agentId, stats);
          return { messages, reason: "max_steps", stats };
        }
      }
    }

    // Penultimate step: inject reminder to call terminal tool
    if (step === maxSteps - 2 && terminalTools.length > 0) {
      messages.push({
        role: "user",
        content: `SYSTEM: You have 2 steps remaining. You MUST call ${terminalTools.join(" or ")} on your next action.`,
      });
    }

    const stepStart = Date.now();
    await compactMessages(messages, { utilization: stats.peakUtilization, summarizer: ctx.summarizer });
    const onChunk: OnTextChunk = (text) => ctx.write("dr_agent_thinking", { agentId: ctx.agentId, text });
    const onReasoning: OnReasoningChunk = (text) => ctx.write("dr_agent_reasoning", { agentId: ctx.agentId, text });

    const llmStart = Date.now();
    const resp = await chatWithTools(messages, tools, config, ctx.signal, onChunk, onReasoning);
    const llmMs = Date.now() - llmStart;

    // Track usage
    stats.steps = step + 1;
    const inputTokens = resp.usage?.inputTokens ?? 0;
    const outputTokens = resp.usage?.outputTokens ?? 0;
    stats.totalInputTokens += inputTokens;
    stats.totalOutputTokens += outputTokens;
    if (contextWindow != null && inputTokens > 0) {
      const utilization = inputTokens / contextWindow;
      if (stats.peakUtilization == null || utilization > stats.peakUtilization) {
        stats.peakUtilization = utilization;
      }
    }

    // Log LLM call timing
    const toolSummary = resp.toolCalls.length > 0 ? resp.toolCalls.map((tc) => tc.name).join("+") : "(text)";
    console.log(
      `[AgentLoop] ${ctx.agentId} step ${step + 1}: LLM ${(llmMs / 1000).toFixed(1)}s → ${toolSummary} | ${inputTokens.toLocaleString()} in + ${outputTokens.toLocaleString()} out`,
    );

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

      // Duplicate detection — skip terminal tools (always allowed)
      if (!terminalTools.includes(call.name)) {
        const sig = `${call.name}:${call.arguments}`;
        if (seenToolCalls.has(sig)) {
          console.warn(`[AgentLoop] ${ctx.agentId} duplicate tool call: ${call.name}`);
          result = `ERROR: You already made this exact call. Try different parameters or report your findings.`;
          toolNames.push(call.name);
          stats.toolCalls++;
          messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });
          continue;
        }
        seenToolCalls.add(sig);
      }

      const toolStart = Date.now();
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
      const toolMs = Date.now() - toolStart;
      console.log(
        `[AgentLoop] ${ctx.agentId}   └ ${call.name} ${(toolMs / 1000).toFixed(1)}s (${(result.length / 1024).toFixed(1)}KB result)`,
      );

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
  const utilStr =
    stats.peakUtilization != null
      ? `, peak ctx ${(stats.peakUtilization * 100).toFixed(1)}%` +
        (stats.contextWindow != null ? ` of ${(stats.contextWindow / 1000).toFixed(0)}K` : "")
      : "";
  console.log(
    `[AgentLoop] ${agentId} done: ${stats.steps} steps, ${stats.toolCalls} tool calls, ` +
      `${stats.totalInputTokens.toLocaleString()} in + ${stats.totalOutputTokens.toLocaleString()} out = ` +
      `${totalTokens.toLocaleString()} tokens, ${(stats.totalDurationMs / 1000).toFixed(1)}s${utilStr}`,
  );
}
