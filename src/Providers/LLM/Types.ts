import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import { log } from "@/Lib/Logger";

// ── Lenient schema for LLM-produced JSON ──────────────────────

export const toolArgsSchema = z.record(z.string(), z.unknown());

/**
 * Tool-call arguments replayed into history were JSON we stored ourselves, but a model can also
 * emit a bare string or array. Replaying that must not throw on every retry of the same turn.
 */
export function parseToolArgs(raw: string): Record<string, unknown> {
  const parsed = toolArgsSchema.safeParse(JSON.parse(jsonrepair(raw)));
  if (parsed.success) return parsed.data;
  log.warn({ module: "LLM" }, `Tool arguments are not an object; replaying as {}: ${raw.slice(0, 120)}`);
  return {};
}

// ── Tool Definition ───────────────────────────────────────────

export const toolSpecSchema = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
});
export type ToolSpec = z.infer<typeof toolSpecSchema>;

// ── Response Types ────────────────────────────────────────────

export const toolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.string(),
  /** Gemini thinking models: opaque signature that must be replayed in history */
  thoughtSignature: z.string().optional(),
});
export type ToolCall = z.infer<typeof toolCallSchema>;

export const tokenUsageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  /** Tokens served from cache (cache hit) */
  cachedInputTokens: z.number().optional(),
  /** Tokens written to cache this request (cache creation cost) */
  cacheCreationTokens: z.number().optional(),
});
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

/** Opaque reasoning state returned by the native Responses API, replayed with tool results. */
export const openAIReasoningItemSchema = z.object({
  id: z.string(),
  type: z.literal("reasoning"),
  summary: z.array(z.object({ type: z.literal("summary_text"), text: z.string() })),
  content: z.array(z.object({ type: z.literal("reasoning_text"), text: z.string() })).optional(),
  encrypted_content: z.string().nullable().optional(),
  status: z.enum(["in_progress", "completed", "incomplete"]).optional(),
});

/** Provider state a reply carries that must be sent back with it on the next turn. Declared once so
 *  the reply and the assistant message it becomes in history cannot drift apart. */
const replayStateShape = {
  /** OpenAI-compatible thinking models may require this after a tool call; DeepSeek V4 requires the
   *  complete reasoning content in subsequent tool-call turns. */
  reasoningContent: z.string().optional(),
  openAIReasoning: z.array(openAIReasoningItemSchema).optional(),
};

export const llmToolResponseSchema = z.object({
  type: z.enum(["text", "tool_calls"]),
  text: z.string(),
  toolCalls: z.array(toolCallSchema),
  /** Tool calls cut off when the model hit its output token limit (stopReason === "length").
   *  Kept out of `toolCalls` so callers never execute partial arguments; stored with replay-safe
   *  arguments ("{}") so history remains structurally valid across all providers. */
  truncatedToolCalls: z.array(toolCallSchema).optional(),
  stopReason: z.string(),
  ...replayStateShape,
  usage: tokenUsageSchema.optional(),
});
export type LlmToolResponse = z.infer<typeof llmToolResponseSchema>;

/** Every tool call in the reply (complete calls followed by any truncated ones). */
export function allReplyToolCalls(resp: LlmToolResponse): ToolCall[] {
  if (resp.truncatedToolCalls == null || resp.truncatedToolCalls.length === 0) return resp.toolCalls;
  return [...resp.toolCalls, ...resp.truncatedToolCalls];
}

function isStrictJsonObject(raw: string): boolean {
  try {
    return toolArgsSchema.safeParse(JSON.parse(raw)).success;
  } catch {
    return false;
  }
}

function sanitizeTruncatedCall(call: ToolCall, index: number): ToolCall {
  return {
    ...call,
    id: call.id.length > 0 ? call.id : `truncated_call_${index}`,
    arguments: "{}",
  };
}

/**
 * When a model hits its output token limit (`stopReason === "length"`), the final tool call
 * (and any earlier call whose arguments fail strict JSON object parsing) may be incomplete.
 * Moving those calls out of `toolCalls` into `truncatedToolCalls` prevents downstream callers
 * from executing jsonrepair-patched or SDK partialParse-patched partial arguments, while keeping
 * earlier completed tool calls runnable.
 */
export function splitTruncatedToolCalls(resp: LlmToolResponse): LlmToolResponse {
  if (resp.stopReason !== "length" || resp.toolCalls.length === 0) return resp;
  if (resp.truncatedToolCalls != null && resp.truncatedToolCalls.length > 0) return resp;

  const complete: ToolCall[] = [];
  const truncated: ToolCall[] = [];
  const lastIdx = resp.toolCalls.length - 1;
  for (let i = 0; i < resp.toolCalls.length; i++) {
    const call = resp.toolCalls[i];
    if (call == null) continue;
    // The final call is always treated as truncated on a length stop: Anthropic's MessageStream
    // runs partialParse on input_json_delta and Gemini returns parsed objects, so strict JSON
    // parsing alone cannot detect truncation on the trailing call.
    if (i === lastIdx || !isStrictJsonObject(call.arguments)) {
      truncated.push(sanitizeTruncatedCall(call, truncated.length));
    } else {
      complete.push(call);
    }
  }
  return {
    ...resp,
    type: complete.length > 0 ? "tool_calls" : "text",
    toolCalls: complete,
    truncatedToolCalls: truncated,
  };
}

// ── Message Types ─────────────────────────────────────────────

const assistantMessageSchema = z.object({
  role: z.literal("assistant"),
  content: z.string(),
  toolCalls: z.array(toolCallSchema).optional(),
  ...replayStateShape,
});

export const chatMessageSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
  assistantMessageSchema,
  z.object({ role: z.literal("tool"), toolCallId: z.string(), name: z.string(), content: z.string() }),
]);
export type ChatMessage = z.infer<typeof chatMessageSchema>;

/** A reply as the assistant turn appended to history. The reply is spread whole and the parse keeps
 *  the message's fields, so replay state added to `replayStateShape` reaches the next request
 *  without any caller listing it. */
export function assistantMessageFrom(resp: LlmToolResponse): ChatMessage {
  const calls = allReplyToolCalls(resp);
  return assistantMessageSchema.parse({
    ...resp,
    role: "assistant",
    content: resp.text,
    toolCalls: calls.length > 0 ? calls : undefined,
  });
}

// ── Streaming callbacks ───────────────────────────────────────

/** Called for each text chunk during streaming. */
export type OnTextChunk = (text: string) => void;
/** Called for each reasoning/thinking chunk during streaming. */
export type OnReasoningChunk = (text: string) => void;
/** Called once at stream end with token usage data. */
export type OnUsage = (usage: TokenUsage) => void;
/** Called once at stream end with the provider's finish reason ("stop", "length", …; "" when the provider sent none). */
export type OnFinish = (finishReason: string) => void;

/**
 * Normalizes vendor-specific completion stop reasons into standard values:
 * "length" (token limit hit), "stop" (natural completion), "tool_calls" (tool invocation),
 * or the original string if unrecognized.
 */
export function normalizeStopReason(raw: string | null | undefined): string {
  if (raw == null || raw.length === 0) return "";
  switch (raw) {
    case "max_tokens":
    case "MAX_TOKENS":
    case "length":
    case "model_context_window_exceeded":
      return "length";
    case "end_turn":
    case "STOP":
    case "stop":
    case "stop_sequence":
      return "stop";
    case "tool_use":
    case "tool_calls":
      return "tool_calls";
    default:
      return raw;
  }
}

// ── Provider adapter interface ────────────────────────────────

import type { LlmProvider } from "@/Types/Settings";

/** Unified interface every LLM provider must implement. */
export interface LlmAdapter {
  /** Simple system + user streaming */
  stream(
    system: string,
    user: string,
    config: LlmProvider,
    signal?: AbortSignal,
    onUsage?: OnUsage,
    onFinish?: OnFinish,
  ): AsyncGenerator<string, void, undefined>;
  /** Full message history streaming (Writer agent final report) */
  streamHistory(
    messages: ChatMessage[],
    config: LlmProvider,
    signal?: AbortSignal,
    onUsage?: OnUsage,
    onFinish?: OnFinish,
  ): AsyncGenerator<string, void, undefined>;
  /** Single tool-calling attempt (retry handled by caller) */
  chatWithTools(
    messages: ChatMessage[],
    tools: ToolSpec[],
    config: LlmProvider,
    signal?: AbortSignal,
    onText?: OnTextChunk,
    onReasoning?: OnReasoningChunk,
  ): Promise<LlmToolResponse>;
}
