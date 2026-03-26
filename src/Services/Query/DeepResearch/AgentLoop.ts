import {
  chatWithTools,
  type ChatMessage,
  type ToolSpec,
  type ToolCall,
  type LlmToolResponse,
} from "@/Providers/LLMTools";
import type { LlmProvider } from "@/Types/Settings";
import { getContextWindow } from "@/Lib/ModelCapabilities";
import type { SseWriter } from "@/Lib/SSE";
import type { ProgressReporter } from "@/Lib/ProgressReporter";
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

// ── Context compression ─────────────────────────────────────

/** Number of recent tool results to keep in full */
const KEEP_RECENT_RESULTS = 3;

type Compressor = (content: string) => string | Promise<string>;

/** Per-tool structured compression for old tool results */
const TOOL_COMPRESSOR: Record<string, Compressor> = {
  // ── Keep as-is (small or critical) ──
  read_paper: identity,
  get_paper_details: identity,
  get_corpus_overview: identity,
  report_status: identity,
  report_evaluation: identity,
  ask_user: identity,

  // ── Structured compression: extract key fields ──
  search_online: compressCandidateList,
  get_references: compressCandidateList,
  find_similar: compressCandidateList,
  search_library: compressEvidenceList,
  batch_execute: compressBatchResult,

  // ── Aggressive: already a short string, but cap just in case ──
  ingest_papers: (s) => s.slice(0, 300),
  add_to_library: identity,
  remove_paper: identity,
};

function identity(s: string): string {
  return s;
}

/** search_online / get_references / find_similar → keep top 10 candidateId + title */
function compressCandidateList(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return content.slice(0, 300);
    const summary = arr.slice(0, 10).map((c) => ({
      candidateId: c.candidateId,
      title: c.title,
      year: c.year,
      quartile: c.quartile,
      citationCount: c.citationCount,
    }));
    return JSON.stringify(summary) + (arr.length > 10 ? `\n... ${arr.length - 10} more candidates omitted` : "");
  } catch {
    return content.slice(0, 300);
  }
}

/** search_library → keep objectId + paperId + score + content first sentence */
function compressEvidenceList(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return content.slice(0, 600);
    const summary = arr.map((c) => ({
      objectId: c.objectId,
      paperId: c.paperId,
      score: c.score,
      paperTitle: c.paperTitle,
      snippet: typeof c.content === "string" ? c.content.slice(0, 80) : "",
    }));
    return JSON.stringify(summary);
  } catch {
    return content.slice(0, 600);
  }
}

/** batch_execute → compress each sub-result with its tool's strategy */
function compressBatchResult(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<{ tool?: string; result?: string; error?: string }>;
    if (!Array.isArray(arr)) return content.slice(0, 600);
    const summary = arr.map((item) => {
      if (item.error != null) return { tool: item.tool, error: item.error };
      const compressor = TOOL_COMPRESSOR[item.tool ?? ""] ?? ((s: string) => s.slice(0, 200));
      return { tool: item.tool, result: compressor(item.result ?? "") };
    });
    return JSON.stringify(summary);
  } catch {
    return content.slice(0, 600);
  }
}

/**
 * Compress old tool results in message history to reduce token consumption.
 * Keeps recent N tool results intact; compresses older ones with structured per-tool strategies.
 * Async to support future LLM-based summarization (e.g. read_paper compression).
 */
async function compactMessages(messages: ChatMessage[]): Promise<ChatMessage[]> {
  const toolIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]!.role === "tool") toolIndices.push(i);
  }

  if (toolIndices.length <= KEEP_RECENT_RESULTS) return messages;

  const cutoffIdx = toolIndices[toolIndices.length - KEEP_RECENT_RESULTS]!;
  const result: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role !== "tool" || i >= cutoffIdx) {
      result.push(msg);
      continue;
    }

    const compressor = TOOL_COMPRESSOR[msg.name ?? ""];
    if (compressor == null || compressor === identity) {
      result.push(msg);
      continue;
    }

    const compressed = await compressor(msg.content);
    result.push(compressed.length < msg.content.length ? { ...msg, content: compressed } : msg);
  }
  return result;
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

  for (let step = 0; step < maxSteps; step++) {
    if (ctx.signal?.aborted) {
      const err = new Error(`Agent ${ctx.agentId} aborted`);
      err.name = "AbortError";
      throw err;
    }

    // Penultimate step: inject reminder to call terminal tool
    if (step === maxSteps - 2 && terminalTools.length > 0) {
      messages.push({
        role: "user",
        content: `SYSTEM: You have 2 steps remaining. You MUST call ${terminalTools.join(" or ")} on your next action.`,
      });
    }

    const stepStart = Date.now();
    const compacted = await compactMessages(messages);
    const resp = await chatWithTools(compacted, tools, config, ctx.signal);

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
