import OpenAISDK from "openai";
import type { ChatMessage, ToolCall, TokenUsage, LlmAdapter } from "./types";
import type { LlmProvider } from "@/Types/Settings";
import { z } from "zod";

/** Vendor extensions (DeepSeek/OpenRouter) carry reasoning text outside the OpenAI delta type. */
const reasoningDeltaSchema = z
  .object({ reasoning_content: z.string().optional(), reasoning: z.string().optional() })
  .passthrough();

// ── Message conversion (shared) ───────────────────────────────

function toOpenAIMessages(messages: ChatMessage[]): OpenAISDK.ChatCompletionMessageParam[] {
  return messages.flatMap((m): OpenAISDK.ChatCompletionMessageParam[] => {
    if (m.role === "system") return [{ role: "system" as const, content: m.content }];
    if (m.role === "user") return [{ role: "user" as const, content: m.content }];
    if (m.role === "tool") return [{ role: "tool" as const, tool_call_id: m.toolCallId, content: m.content }];
    const base = {
      role: "assistant",
      content: m.content || null,
      ...(m.reasoningContent != null ? { reasoning_content: m.reasoningContent } : {}),
    } as OpenAISDK.ChatCompletionAssistantMessageParam;
    if (m.toolCalls != null && m.toolCalls.length > 0) {
      base.tool_calls = m.toolCalls.map((tc) => ({
        id: tc.id,
        type: "function" as const,
        function: { name: tc.name, arguments: tc.arguments },
      }));
    }
    return [base];
  });
}

// ── Helpers ──────────────────────────────────────────────────

function parseUsage(raw: Record<string, unknown>, promptTokens: number, completionTokens: number): TokenUsage {
  const details = raw.prompt_tokens_details as Record<string, number> | undefined;
  const cachedInputTokens = (raw.prompt_cache_hit_tokens as number | undefined) ?? details?.cached_tokens;
  const cacheCreationTokens = raw.prompt_cache_miss_tokens as number | undefined;
  return {
    inputTokens: promptTokens,
    outputTokens: completionTokens,
    ...(cachedInputTokens != null ? { cachedInputTokens } : {}),
    ...(cacheCreationTokens != null ? { cacheCreationTokens } : {}),
  };
}

/**
 * Hosts whose chat API honours the `thinking: { type }` switch (verified 2026-10-25 against DeepSeek
 * and SiliconFlow). Strict OpenAI-style endpoints reject unknown fields, so everyone else only gets
 * the parameter when the model entry sets it explicitly.
 */
const THINKING_SWITCH_HOSTS = ["deepseek.com", "siliconflow.cn", "siliconflow.com"];

function hostSupportsThinkingSwitch(baseUrl: string): boolean {
  if (!URL.canParse(baseUrl)) return false;
  const host = new URL(baseUrl).hostname;
  return THINKING_SWITCH_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Hybrid thinking is OFF unless the model entry enables it. Reasoning tokens count against
 * max_tokens on these models, so with thinking on a long evidence prompt can spend the whole
 * budget before any answer text (deepseek-flash, 2026-10-25: 15.5K reasoning tokens, empty answer).
 */
export function thinkingParam(config: LlmProvider): { thinking?: { type: "enabled" | "disabled" } } {
  if (config.thinking == null && !hostSupportsThinkingSwitch(config.baseUrl)) return {};
  return { thinking: { type: config.thinking ?? "disabled" } };
}

// ── Adapter ───────────────────────────────────────────────────

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage, onFinish) {
    const client = new OpenAISDK({ baseURL: config.baseUrl, apiKey: config.apiKey });
    const stream = await client.chat.completions.create(
      {
        model: config.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: config.maxTokens,
        temperature: config.temperature,
        ...thinkingParam(config),
        stream: true,
        ...(onUsage != null ? { stream_options: { include_usage: true } } : {}),
      },
      { signal },
    );
    let finishReason = "";
    for await (const chunk of stream) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      const choice = chunk.choices[0];
      const delta = choice?.delta?.content;
      if (delta != null) yield delta;
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (onUsage != null && chunk.usage != null) {
        onUsage(
          parseUsage(
            chunk.usage as unknown as Record<string, unknown>,
            chunk.usage.prompt_tokens,
            chunk.usage.completion_tokens,
          ),
        );
      }
    }
    onFinish?.(finishReason);
  },

  async *streamHistory(messages, config, signal, onUsage, onFinish) {
    const client = new OpenAISDK({ baseURL: config.baseUrl, apiKey: config.apiKey });
    const stream = await client.chat.completions.create(
      {
        model: config.model,
        messages: toOpenAIMessages(messages),
        max_tokens: config.maxTokens,
        temperature: config.temperature,
        ...thinkingParam(config),
        stream: true,
        ...(onUsage != null ? { stream_options: { include_usage: true } } : {}),
      },
      { signal },
    );
    let finishReason = "";
    for await (const chunk of stream) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      const choice = chunk.choices[0];
      const delta = choice?.delta?.content;
      if (delta != null) yield delta;
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (onUsage != null && chunk.usage != null) {
        onUsage(
          parseUsage(
            chunk.usage as unknown as Record<string, unknown>,
            chunk.usage.prompt_tokens,
            chunk.usage.completion_tokens,
          ),
        );
      }
    }
    onFinish?.(finishReason);
  },

  async chatWithTools(messages, tools, config, signal, onText, onReasoning) {
    const client = new OpenAISDK({ baseURL: config.baseUrl, apiKey: config.apiKey });
    const stream = await client.chat.completions.create(
      {
        model: config.model,
        max_tokens: config.maxTokens,
        temperature: config.temperature,
        ...thinkingParam(config),
        stream: true,
        stream_options: { include_usage: true },
        messages: toOpenAIMessages(messages),
        tools: tools.map((t) => ({
          type: "function" as const,
          function: { name: t.name, description: t.description, parameters: t.parameters },
        })),
      },
      { signal },
    );

    let text = "";
    let reasoningContent = "";
    const tcMap = new Map<number, { id: string; name: string; arguments: string }>();
    let finishReason = "";
    let usage: TokenUsage | undefined;

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      if (choice?.delta?.content != null && choice.delta.content.length > 0) {
        text += choice.delta.content;
        onText?.(choice.delta.content);
      }
      const extra = reasoningDeltaSchema.safeParse(choice?.delta);
      const reasoning = extra.success ? (extra.data.reasoning_content ?? extra.data.reasoning) : undefined;
      if (reasoning != null && reasoning.length > 0) {
        reasoningContent += reasoning;
        onReasoning?.(reasoning);
      }
      if (choice?.delta?.tool_calls != null) {
        for (const tc of choice.delta.tool_calls) {
          const existing = tcMap.get(tc.index) ?? { id: "", name: "", arguments: "" };
          if (tc.id != null && tc.id.length > 0) existing.id = tc.id;
          if (tc.function?.name != null && tc.function.name.length > 0) existing.name += tc.function.name;
          if (tc.function?.arguments != null && tc.function.arguments.length > 0)
            existing.arguments += tc.function.arguments;
          tcMap.set(tc.index, existing);
        }
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (chunk.usage) {
        usage = parseUsage(
          chunk.usage as unknown as Record<string, unknown>,
          chunk.usage.prompt_tokens,
          chunk.usage.completion_tokens,
        );
      }
    }

    const toolCalls: ToolCall[] = [...tcMap.values()];
    return {
      type: (toolCalls.length > 0 ? "tool_calls" : "text") as "text" | "tool_calls",
      text,
      toolCalls,
      ...(reasoningContent.length > 0 ? { reasoningContent } : {}),
      // An empty finish reason is meaningful: some OpenAI-compatible providers silently end an
      // aborted stream without throwing. The facade combines this with its own timeout signal and
      // must not misclassify a partial response as a normal stop.
      stopReason: finishReason,
      usage,
    };
  },
};
