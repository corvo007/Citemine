import { createHash } from "node:crypto";
import OpenAISDK from "openai";
import { ProviderError } from "@/Lib/Errors/ApiError";
import { openAIBaseUrl } from "@/Lib/Models/OpenAIEndpoint";
import type { LlmProvider } from "@/Types/Settings";
import { openAIReasoningItemSchema, normalizeStopReason } from "./Types";
import type { ChatMessage, LlmAdapter, LlmToolResponse, OnReasoningChunk, ToolSpec } from "./Types";

function toResponseInput(messages: ChatMessage[]): OpenAISDK.Responses.ResponseInput {
  return messages.flatMap((message): OpenAISDK.Responses.ResponseInputItem[] => {
    if (message.role === "tool") {
      return [{ type: "function_call_output", call_id: message.toolCallId, output: message.content }];
    }
    if (message.role !== "assistant") return [{ role: message.role, content: message.content }];
    return [
      ...(message.openAIReasoning ?? []),
      ...(message.content.length > 0 ? [{ role: "assistant" as const, content: message.content }] : []),
      ...(message.toolCalls ?? []).map((call) => ({
        type: "function_call" as const,
        call_id: call.id,
        name: call.name,
        arguments: call.arguments,
      })),
    ];
  });
}

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage, onFinish) {
    yield* adapter.streamHistory(
      [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      config,
      signal,
      onUsage,
      onFinish,
    );
  },
  async *streamHistory(messages, config, signal, onUsage, onFinish) {
    const response = yield* responseTurn(messages, [], config, signal);
    if (response.usage != null) onUsage?.(response.usage);
    onFinish?.(normalizeStopReason(response.stopReason));
  },
  async chatWithTools(messages, tools, config, signal, onText, onReasoning) {
    const stream = responseTurn(messages, tools, config, signal, onReasoning);
    let next = await stream.next();
    while (next.done !== true) {
      onText?.(next.value);
      next = await stream.next();
    }
    return next.value;
  },
};

/** Stable cache shard key for concurrent siblings & multi-turn loops sharing the same system prompt + tools. */
function buildPromptCacheKey(messages: ChatMessage[], tools: ToolSpec[], model: string): string | undefined {
  const systemText = messages.find((m) => m.role === "system")?.content ?? "";
  if (tools.length === 0 && messages.length <= 2 && systemText.length < 1000) return undefined;
  const hash = createHash("sha256")
    .update(model)
    .update("\0")
    .update(systemText)
    .update("\0")
    .update(tools.map((t) => t.name).join(","))
    .digest("hex")
    .slice(0, 24);
  return `cm-${hash}`;
}

/** One streaming path for quick answers, writer history and tool turns. */
async function* responseTurn(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
  onReasoning?: OnReasoningChunk,
): AsyncGenerator<string, LlmToolResponse, undefined> {
  const client = new OpenAISDK({
    baseURL: openAIBaseUrl(config.baseUrl),
    apiKey: config.apiKey || "no-key",
    ...(config.apiKey.length === 0 ? { defaultHeaders: { Authorization: null } } : {}),
    maxRetries: 0,
  });
  const thinking = config.thinking;
  const promptCacheKey = buildPromptCacheKey(messages, tools, config.model);
  const stream = await client.responses.create(
    {
      model: config.model,
      input: toResponseInput(messages),
      ...(promptCacheKey != null ? { prompt_cache_key: promptCacheKey } : {}),
      ...(config.maxTokens != null ? { max_output_tokens: config.maxTokens } : {}),
      ...(config.temperature != null ? { temperature: config.temperature } : {}),
      // Native reasoning uses effort instead of the compatible vendors' `thinking` field.
      // `low` is supported even when a model cannot turn reasoning completely off.
      ...(thinking === "disabled" ? { reasoning: { effort: "low" as const } } : {}),
      ...(thinking === "enabled" ? { reasoning: { effort: "medium" as const } } : {}),
      store: false,
      include: ["reasoning.encrypted_content"],
      stream: true,
      ...(tools.length > 0
        ? { tools: tools.map((tool) => ({ type: "function" as const, ...tool, strict: false })) }
        : {}),
    },
    { signal },
  );
  let response: OpenAISDK.Responses.Response | undefined;
  for await (const event of stream) {
    signal?.throwIfAborted();
    if (event.type === "response.output_text.delta") yield event.delta;
    if (event.type === "response.reasoning_summary_text.delta") onReasoning?.(event.delta);
    if (event.type === "error") throw new ProviderError(event.message, "openai", false, { code: event.code });
    if (event.type === "response.completed" || event.type === "response.incomplete" || event.type === "response.failed")
      response = event.response;
  }
  signal?.throwIfAborted();
  if (response == null) throw new ProviderError("OpenAI stream ended without a final response", "openai", true);
  if (response.error != null) {
    throw new ProviderError(response.error.message, "openai", response.error.code === "server_error", {
      code: response.error.code,
    });
  }
  if (response.status === "failed") throw new ProviderError("OpenAI response failed", "openai", true);
  if (response.incomplete_details?.reason === "content_filter") {
    throw new ProviderError("OpenAI filtered the response (content_filter)", "openai", false);
  }
  const text = response.output
    .flatMap((item) => {
      if (item.type !== "message") return [];
      return item.content.map((part) => {
        if (part.type === "refusal") throw new ProviderError(`OpenAI refused: ${part.refusal}`, "openai", false);
        return part.text;
      });
    })
    .join("");
  const toolCalls: Array<{ id: string; name: string; arguments: string }> = [];
  const truncatedToolCalls: Array<{ id: string; name: string; arguments: string }> = [];
  for (const item of response.output) {
    if (item.type !== "function_call") continue;
    if (item.status === "incomplete") {
      truncatedToolCalls.push({
        id: item.call_id.length > 0 ? item.call_id : `truncated_call_${truncatedToolCalls.length}`,
        name: item.name,
        arguments: "{}",
      });
    } else {
      toolCalls.push({ id: item.call_id, name: item.name, arguments: item.arguments });
    }
  }
  const openAIReasoning = response.output
    .filter((item) => item.type === "reasoning")
    .map((item) => openAIReasoningItemSchema.parse(item));
  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text,
    toolCalls,
    ...(truncatedToolCalls.length > 0 ? { truncatedToolCalls } : {}),
    openAIReasoning,
    stopReason:
      response.status === "incomplete" || truncatedToolCalls.length > 0
        ? "length"
        : toolCalls.length > 0
          ? "tool_calls"
          : "stop",
    ...(response.usage != null
      ? {
          usage: {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
            cachedInputTokens: response.usage.input_tokens_details.cached_tokens,
          },
        }
      : {}),
  };
}
