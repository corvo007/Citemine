import OpenAISDK from "openai";
import type { ChatMessage, ToolCall, TokenUsage, LlmAdapter } from "./Types";
import { normalizeStopReason } from "./Types";
import type { LlmProvider } from "@/Types/Settings";
import { z } from "zod";
import { isOpenAIEndpoint, openAIBaseUrl, usesOpenAIResponses } from "@/Lib/Models/OpenAIEndpoint";
import { adapter as responses } from "./OpenAIResponses";

/** Vendor extensions (DeepSeek/OpenRouter) carry reasoning text outside the OpenAI delta type. */
const reasoningDeltaSchema = z
  .object({ reasoning_content: z.string().optional(), reasoning: z.string().optional() })
  .passthrough();

const openAIUsageExtrasSchema = z
  .object({
    prompt_tokens_details: z.object({ cached_tokens: z.number().optional() }).passthrough().optional(),
    prompt_cache_hit_tokens: z.number().optional(),
    prompt_cache_miss_tokens: z.number().optional(),
  })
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

function parseUsage(raw: unknown, promptTokens: number, completionTokens: number): TokenUsage {
  const parsed = openAIUsageExtrasSchema.safeParse(raw);
  const extras = parsed.success ? parsed.data : undefined;
  const cachedInputTokens = extras?.prompt_cache_hit_tokens ?? extras?.prompt_tokens_details?.cached_tokens;
  const cacheCreationTokens = extras?.prompt_cache_miss_tokens;
  return {
    inputTokens: promptTokens,
    outputTokens: completionTokens,
    ...(cachedInputTokens != null ? { cachedInputTokens } : {}),
    ...(cacheCreationTokens != null ? { cacheCreationTokens } : {}),
  };
}

/**
 * Hybrid-thinking switch, sent to OpenAI-compatible endpoints as `thinking: { type }` (DeepSeek and
 * SiliconFlow honour it; verified 2026-10-25). Unset or "provider" sends nothing for every role.
 */
export function thinkingParam(config: LlmProvider): { thinking?: { type: "enabled" | "disabled" } } {
  if (isOpenAIEndpoint(config.baseUrl)) return {};
  const mode = config.thinking;
  if (mode == null || mode === "provider") return {};
  return { thinking: { type: mode } };
}

/**
 * Build an OpenAI SDK client with SDK-level retries disabled (retries are owned by our outer layer)
 * and without an Authorization header when no API key is configured.
 */
function createOpenAIClient(config: LlmProvider): OpenAISDK {
  return new OpenAISDK({
    baseURL: openAIBaseUrl(config.baseUrl),
    apiKey: config.apiKey || "no-key",
    ...(config.apiKey.length === 0 ? { defaultHeaders: { Authorization: null } } : {}),
    maxRetries: 0,
  });
}

// ── Adapter ───────────────────────────────────────────────────

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage, onFinish) {
    if (usesOpenAIResponses(config.baseUrl, config.model)) {
      yield* responses.stream(system, user, config, signal, onUsage, onFinish);
      return;
    }
    const client = createOpenAIClient(config);
    const stream = await client.chat.completions.create(
      {
        model: config.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...(config.maxTokens != null ? { max_tokens: config.maxTokens } : {}),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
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
        onUsage(parseUsage(chunk.usage, chunk.usage.prompt_tokens, chunk.usage.completion_tokens));
      }
    }
    onFinish?.(normalizeStopReason(finishReason));
  },

  async *streamHistory(messages, config, signal, onUsage, onFinish) {
    if (usesOpenAIResponses(config.baseUrl, config.model)) {
      yield* responses.streamHistory(messages, config, signal, onUsage, onFinish);
      return;
    }
    const client = createOpenAIClient(config);
    const stream = await client.chat.completions.create(
      {
        model: config.model,
        messages: toOpenAIMessages(messages),
        ...(config.maxTokens != null ? { max_tokens: config.maxTokens } : {}),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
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
        onUsage(parseUsage(chunk.usage, chunk.usage.prompt_tokens, chunk.usage.completion_tokens));
      }
    }
    onFinish?.(normalizeStopReason(finishReason));
  },

  async chatWithTools(messages, tools, config, signal, onText, onReasoning) {
    if (usesOpenAIResponses(config.baseUrl, config.model)) {
      return responses.chatWithTools(messages, tools, config, signal, onText, onReasoning);
    }
    const client = createOpenAIClient(config);
    const stream = await client.chat.completions.create(
      {
        model: config.model,
        ...(config.maxTokens != null ? { max_tokens: config.maxTokens } : {}),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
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
        usage = parseUsage(chunk.usage, chunk.usage.prompt_tokens, chunk.usage.completion_tokens);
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
      stopReason: normalizeStopReason(finishReason),
      usage,
    };
  },
};
