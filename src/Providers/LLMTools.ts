import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, type Part } from "@google/genai";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import { withRetry } from "@/Lib/Retry";
import { wrapLlmError } from "@/Providers/LLM";
import type { LlmProvider } from "@/Types/Settings";

// ── Lenient schemas for LLM-produced JSON ───────────────────

const toolArgsSchema = z.record(z.string(), z.unknown());

// ── Tool Definition ─────────────────────────────────────────

export const toolSpecSchema = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
});
export type ToolSpec = z.infer<typeof toolSpecSchema>;

// ── Response Types ──────────────────────────────────────────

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

export const llmToolResponseSchema = z.object({
  type: z.enum(["text", "tool_calls"]),
  text: z.string(),
  toolCalls: z.array(toolCallSchema),
  stopReason: z.string(),
  usage: tokenUsageSchema.optional(),
});
export type LlmToolResponse = z.infer<typeof llmToolResponseSchema>;

// ── Message Types ───────────────────────────────────────────

export const chatMessageSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
  z.object({ role: z.literal("assistant"), content: z.string(), toolCalls: z.array(toolCallSchema).optional() }),
  z.object({ role: z.literal("tool"), toolCallId: z.string(), name: z.string(), content: z.string() }),
]);
export type ChatMessage = z.infer<typeof chatMessageSchema>;

// ── Streaming callback ──────────────────────────────────────

/** Called for each text chunk during streaming. */
export type OnTextChunk = (text: string) => void;
/** Called for each reasoning/thinking chunk during streaming. */
export type OnReasoningChunk = (text: string) => void;

// ── Main Entry Point ────────────────────────────────────────

/** Per-attempt timeout to prevent infinite hangs on half-broken connections (5 min) */
const CHAT_ATTEMPT_TIMEOUT_MS = 5 * 60 * 1000;

export async function chatWithTools(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
  onTextChunk?: OnTextChunk,
  onReasoningChunk?: OnReasoningChunk,
): Promise<LlmToolResponse> {
  return withRetry(
    () => {
      // Fresh timeout per attempt so retries get full 5 min each
      const attemptTimeout = AbortSignal.timeout(CHAT_ATTEMPT_TIMEOUT_MS);
      const attemptSignal = signal != null ? AbortSignal.any([signal, attemptTimeout]) : attemptTimeout;
      try {
        switch (config.provider) {
          case "anthropic":
            return callAnthropic(messages, tools, config, attemptSignal, onTextChunk, onReasoningChunk);
          case "gemini":
            return callGemini(messages, tools, config, attemptSignal, onTextChunk);
          default:
            return callOpenAI(messages, tools, config, attemptSignal, onTextChunk, onReasoningChunk);
        }
      } catch (err) {
        throw wrapLlmError(err, config.provider);
      }
    },
    {
      attempts: 3,
      baseDelayMs: 1000,
      label: "chatWithTools",
      signal,
      shouldRetry: (err) => err.name !== "AbortError",
    },
  );
}

// ── OpenAI (streaming) ──────────────────────────────────────

async function callOpenAI(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
  onTextChunk?: OnTextChunk,
  onReasoningChunk?: OnReasoningChunk,
): Promise<LlmToolResponse> {
  const client = new OpenAI({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const stream = await client.chat.completions.create(
    {
      model: config.model,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
      stream: true,
      stream_options: { include_usage: true },
      messages: messages.flatMap((m): OpenAI.ChatCompletionMessageParam[] => {
        if (m.role === "system") return [{ role: "system" as const, content: m.content }];
        if (m.role === "user") return [{ role: "user" as const, content: m.content }];
        if (m.role === "tool") return [{ role: "tool" as const, tool_call_id: m.toolCallId, content: m.content }];
        const base: OpenAI.ChatCompletionAssistantMessageParam = { role: "assistant", content: m.content || null };
        if (m.toolCalls != null && m.toolCalls.length > 0) {
          base.tool_calls = m.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function" as const,
            function: { name: tc.name, arguments: tc.arguments },
          }));
        }
        return [base];
      }),
      tools: tools.map((t) => ({
        type: "function" as const,
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
    },
    { signal },
  );

  let text = "";
  const tcMap = new Map<number, { id: string; name: string; arguments: string }>();
  let finishReason = "";
  let usage: TokenUsage | undefined;

  for await (const chunk of stream) {
    const choice = chunk.choices[0];
    if (choice?.delta?.content) {
      text += choice.delta.content;
      onTextChunk?.(choice.delta.content);
    }
    // Reasoning/thinking tokens (DeepSeek-R1 style: reasoning_content, OpenAI o-series: reasoning)
    const delta = choice?.delta as Record<string, unknown> | undefined;
    const reasoning = (delta?.reasoning_content ?? delta?.reasoning) as string | undefined;
    if (reasoning != null && reasoning.length > 0) {
      onReasoningChunk?.(reasoning);
    }
    if (choice?.delta?.tool_calls) {
      for (const tc of choice.delta.tool_calls) {
        const existing = tcMap.get(tc.index) ?? { id: "", name: "", arguments: "" };
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.name += tc.function.name;
        if (tc.function?.arguments) existing.arguments += tc.function.arguments;
        tcMap.set(tc.index, existing);
      }
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    if (chunk.usage) {
      // DeepSeek: prompt_cache_hit_tokens / prompt_cache_miss_tokens
      // OpenAI: prompt_tokens_details.cached_tokens
      const raw = chunk.usage as unknown as Record<string, unknown>;
      const details = raw.prompt_tokens_details as Record<string, number> | undefined;
      const cachedInputTokens = (raw.prompt_cache_hit_tokens as number | undefined) ?? details?.cached_tokens;
      // DeepSeek: prompt_cache_miss_tokens ≈ cache creation (written but not hit)
      const cacheCreationTokens = raw.prompt_cache_miss_tokens as number | undefined;
      usage = {
        inputTokens: chunk.usage.prompt_tokens,
        outputTokens: chunk.usage.completion_tokens,
        ...(cachedInputTokens != null ? { cachedInputTokens } : {}),
        ...(cacheCreationTokens != null ? { cacheCreationTokens } : {}),
      };
    }
  }

  const toolCalls: ToolCall[] = [...tcMap.values()];
  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text,
    toolCalls,
    stopReason: finishReason || "stop",
    usage,
  };
}

// ── Anthropic (streaming) ───────────────────────────────────

async function callAnthropic(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
  onTextChunk?: OnTextChunk,
  onReasoningChunk?: OnReasoningChunk,
): Promise<LlmToolResponse> {
  const client = new Anthropic({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  const anthropicMsgs: Anthropic.MessageParam[] = [];
  for (const m of nonSystem) {
    if (m.role === "user") {
      anthropicMsgs.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (m.content) content.push({ type: "text", text: m.content });
      if (m.toolCalls != null && m.toolCalls.length > 0) {
        for (const tc of m.toolCalls) {
          content.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: toolArgsSchema.parse(JSON.parse(jsonrepair(tc.arguments))),
          });
        }
      }
      anthropicMsgs.push({ role: "assistant", content });
    } else if (m.role === "tool") {
      const last = anthropicMsgs[anthropicMsgs.length - 1];
      if (last?.role === "user" && Array.isArray(last.content)) {
        (last.content as Anthropic.ContentBlockParam[]).push({
          type: "tool_result",
          tool_use_id: m.toolCallId,
          content: m.content,
        });
      } else {
        anthropicMsgs.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }],
        });
      }
    }
  }

  // Stream events to keep connection alive + emit text chunks
  const stream = client.messages.stream(
    {
      model: config.model,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
      system: systemMsg?.content ?? "",
      messages: anthropicMsgs,
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters as Anthropic.Tool.InputSchema,
      })),
    },
    { signal },
  );

  // Listen for text deltas as they arrive
  if (onTextChunk != null) {
    stream.on("text", (text) => onTextChunk(text));
  }
  // Anthropic extended thinking: 'thinking' content blocks emit thinking_delta
  if (onReasoningChunk != null) {
    stream.on("contentBlock", (block) => {
      if (block.type === "thinking" && "thinking" in block) {
        onReasoningChunk(block.thinking as string);
      }
    });
  }

  const resp = await stream.finalMessage();

  const text = resp.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

  const toolCalls: ToolCall[] = resp.content
    .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
    .map((b) => ({ id: b.id, name: b.name, arguments: JSON.stringify(b.input) }));

  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text,
    toolCalls,
    stopReason: resp.stop_reason ?? "end_turn",
    usage: {
      inputTokens: resp.usage.input_tokens,
      outputTokens: resp.usage.output_tokens,
      // Anthropic prompt caching: cache_read_input_tokens + cache_creation_input_tokens
      ...("cache_read_input_tokens" in resp.usage
        ? { cachedInputTokens: (resp.usage as unknown as Record<string, number>).cache_read_input_tokens }
        : {}),
      ...("cache_creation_input_tokens" in resp.usage
        ? { cacheCreationTokens: (resp.usage as unknown as Record<string, number>).cache_creation_input_tokens }
        : {}),
    },
  };
}

// ── Gemini (streaming) ──────────────────────────────────────

async function callGemini(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
  onTextChunk?: OnTextChunk,
): Promise<LlmToolResponse> {
  const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });
  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  const contents = nonSystem.map((m) => {
    if (m.role === "user") return { role: "user" as const, parts: [{ text: m.content }] };
    if (m.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      if (m.toolCalls != null && m.toolCalls.length > 0) {
        for (const tc of m.toolCalls) {
          const fcPart: Record<string, unknown> = {
            functionCall: { name: tc.name, args: toolArgsSchema.parse(JSON.parse(jsonrepair(tc.arguments))) },
          };
          if (tc.thoughtSignature != null) fcPart["thoughtSignature"] = tc.thoughtSignature;
          parts.push(fcPart);
        }
      }
      return { role: "model" as const, parts };
    }
    // tool → functionResponse
    return {
      role: "user" as const,
      parts: [{ functionResponse: { name: m.name, response: { result: m.content } } }],
    };
  });

  let textContent = "";
  const toolCalls: ToolCall[] = [];
  let finishReason = "STOP";
  let usageMeta: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;

  const stream = await ai.models.generateContentStream({
    model: config.model,
    contents,
    config: {
      systemInstruction: systemMsg?.content,
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
      tools: [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ],
      abortSignal: signal,
    },
  });

  for await (const chunk of stream) {
    const candidate = chunk.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    for (const p of parts) {
      if ((p as Part).text != null) {
        const t = (p as Part).text as string;
        textContent += t;
        onTextChunk?.(t);
      }
      if ((p as Part).functionCall != null) {
        const fc = (p as Part).functionCall as { name: string; args: Record<string, unknown> };
        const raw = p as Record<string, unknown>;
        const sig = typeof raw["thoughtSignature"] === "string" ? raw["thoughtSignature"] : undefined;
        toolCalls.push({ id: randomUUID(), name: fc.name, arguments: JSON.stringify(fc.args), thoughtSignature: sig });
      }
    }
    if (candidate?.finishReason) finishReason = candidate.finishReason;
    if (chunk.usageMetadata) usageMeta = chunk.usageMetadata;
  }

  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text: textContent,
    toolCalls,
    stopReason: finishReason,
    usage: usageMeta
      ? {
          inputTokens: usageMeta.promptTokenCount ?? 0,
          outputTokens: usageMeta.candidatesTokenCount ?? 0,
          // Gemini: cachedContentTokenCount (context caching)
          ...((usageMeta as Record<string, unknown>).cachedContentTokenCount != null
            ? { cachedInputTokens: (usageMeta as Record<string, unknown>).cachedContentTokenCount as number }
            : {}),
        }
      : undefined,
  };
}
