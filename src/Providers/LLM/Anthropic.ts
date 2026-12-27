import AnthropicSDK from "@anthropic-ai/sdk";
import { z } from "zod";
import { ProviderError } from "@/Lib/Errors/ApiError";
import type { ChatMessage, ToolCall, LlmAdapter, OnUsage } from "./Types";
import { parseToolArgs, normalizeStopReason } from "./Types";
import type { LlmProvider } from "@/Types/Settings";
import { getModelCapabilities } from "@/Lib/Models/ModelCapabilities";

/** Messages requires max_tokens. Unset uses the local catalog; generation never queries model metadata. */
async function maxTokens(config: LlmProvider): Promise<number> {
  if (config.maxTokens != null) return config.maxTokens;
  const capabilities = await getModelCapabilities(config.model, config.baseModel);
  if (capabilities?.maxOutputTokens == null) {
    throw new ProviderError(
      `${config.model}: no output limit in the local model catalog. Set Capability name to the real model or configure Max tokens in LLM Services.`,
      "anthropic",
      false,
    );
  }
  return capabilities.maxOutputTokens;
}

const EPHEMERAL_CACHE: AnthropicSDK.CacheControlEphemeral = { type: "ephemeral" };

function cachedSystemBlocks(system: string): AnthropicSDK.TextBlockParam[] | undefined {
  if (system.length === 0) return undefined;
  return [{ type: "text", text: system, cache_control: EPHEMERAL_CACHE }];
}

/** Mark the last cacheable user/tool_result block so multi-turn loops reuse the full prefix cache. */
function withTrailingCacheControl(msgs: AnthropicSDK.MessageParam[]): AnthropicSDK.MessageParam[] {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const msg = msgs[i];
    if (msg == null || msg.role !== "user") continue;
    if (typeof msg.content === "string") {
      if (msg.content.length === 0) continue;
      return [
        ...msgs.slice(0, i),
        { role: "user", content: [{ type: "text", text: msg.content, cache_control: EPHEMERAL_CACHE }] },
        ...msgs.slice(i + 1),
      ];
    }
    const lastIdx = msg.content.length - 1;
    const lastBlock = msg.content[lastIdx];
    if (lastBlock != null && (lastBlock.type === "text" || lastBlock.type === "tool_result")) {
      const updated = [...msg.content];
      updated[lastIdx] = { ...lastBlock, cache_control: EPHEMERAL_CACHE };
      return [...msgs.slice(0, i), { role: "user", content: updated }, ...msgs.slice(i + 1)];
    }
  }
  return msgs;
}

// ── Message conversion (shared) ───────────────────────────────

function toAnthropicMessages(nonSystem: ChatMessage[]): AnthropicSDK.MessageParam[] {
  const msgs: AnthropicSDK.MessageParam[] = [];
  for (const m of nonSystem) {
    if (m.role === "user") {
      msgs.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      const content: AnthropicSDK.ContentBlockParam[] = [];
      if (m.content) content.push({ type: "text", text: m.content });
      if (m.toolCalls != null && m.toolCalls.length > 0) {
        for (const tc of m.toolCalls) {
          content.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: parseToolArgs(tc.arguments),
          });
        }
      }
      msgs.push({ role: "assistant", content });
    } else if (m.role === "tool") {
      const last = msgs[msgs.length - 1];
      if (last?.role === "user" && Array.isArray(last.content)) {
        (last.content as AnthropicSDK.ContentBlockParam[]).push({
          type: "tool_result",
          tool_use_id: m.toolCallId,
          content: m.content,
        });
      } else {
        msgs.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }],
        });
      }
    }
  }
  return msgs;
}

function splitSystem(messages: ChatMessage[]): { system: string; nonSystem: ChatMessage[] } {
  const systemMsg = messages.find((m) => m.role === "system");
  return { system: systemMsg?.content ?? "", nonSystem: messages.filter((m) => m.role !== "system") };
}

// ── Helpers ──────────────────────────────────────────────────

const refusedResponseSchema = z.object({
  stop_reason: z.literal("refusal"),
  stop_details: z.object({ category: z.string().nullish(), explanation: z.string().nullish() }).nullish(),
});

/** A classifier can close a partial tool block before refusing. Never execute that block or retry
 * the unchanged request as an outage. Read the raw delta: older SDKs drop stop_details on assembly. */
function getRefusalError(response: unknown, model: string): ProviderError | undefined {
  const parsed = refusedResponseSchema.safeParse(response);
  if (!parsed.success) return undefined;
  const details = parsed.data.stop_details;
  const category = details?.category != null ? `, category=${details.category}` : "";
  return new ProviderError(
    `${model}: Anthropic refused the response (stop_reason=refusal${category}).`,
    "anthropic",
    false,
    { stopReason: "refusal", ...details },
  );
}

function emitStreamUsage(event: AnthropicSDK.MessageStreamEvent, onUsage: OnUsage): void {
  if (event.type !== "message_delta") return;
  const u = event.usage;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheCreation = u.cache_creation_input_tokens ?? 0;
  onUsage({
    // Anthropic reports non-cached input_tokens separately; sum them to match OpenAI/DeepSeek semantics.
    inputTokens: (u.input_tokens ?? 0) + cacheRead + cacheCreation,
    outputTokens: u.output_tokens,
    ...(u.cache_read_input_tokens != null ? { cachedInputTokens: u.cache_read_input_tokens } : {}),
    ...(u.cache_creation_input_tokens != null ? { cacheCreationTokens: u.cache_creation_input_tokens } : {}),
  });
}

/**
 * Build an Anthropic SDK client with SDK-level retries disabled (retries are owned by our outer layer)
 * and with `X-Api-Key` explicitly omitted when no API key is configured.
 */
function createAnthropicClient(config: LlmProvider): AnthropicSDK {
  return new AnthropicSDK({
    baseURL: config.baseUrl,
    apiKey: config.apiKey.length === 0 ? null : config.apiKey,
    ...(config.apiKey.length === 0 ? { defaultHeaders: { "X-Api-Key": null } } : {}),
    maxRetries: 0,
  });
}

// ── Adapter ───────────────────────────────────────────────────

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage, onFinish) {
    const client = createAnthropicClient(config);
    const stream = client.messages.stream(
      {
        model: config.model,
        system,
        messages: [{ role: "user", content: user }],
        max_tokens: await maxTokens(config),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
      },
      { signal },
    );
    let stopReason = "";
    let refusal: ProviderError | undefined;
    for await (const event of stream) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      if (event.type === "message_delta" && event.delta.stop_reason != null) stopReason = event.delta.stop_reason;
      if (event.type === "message_delta") refusal ??= getRefusalError(event.delta, config.model);
      if (onUsage != null) emitStreamUsage(event, onUsage);
    }
    if (refusal != null) throw refusal;
    onFinish?.(normalizeStopReason(stopReason));
  },

  async *streamHistory(messages, config, signal, onUsage, onFinish) {
    const { system, nonSystem } = splitSystem(messages);
    const client = createAnthropicClient(config);
    const systemBlocks = cachedSystemBlocks(system);
    const stream = client.messages.stream(
      {
        model: config.model,
        ...(systemBlocks != null ? { system: systemBlocks } : {}),
        messages: withTrailingCacheControl(toAnthropicMessages(nonSystem)),
        max_tokens: await maxTokens(config),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
      },
      { signal },
    );
    let stopReason = "";
    let refusal: ProviderError | undefined;
    for await (const event of stream) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      if (event.type === "message_delta" && event.delta.stop_reason != null) stopReason = event.delta.stop_reason;
      if (event.type === "message_delta") refusal ??= getRefusalError(event.delta, config.model);
      if (onUsage != null) emitStreamUsage(event, onUsage);
    }
    if (refusal != null) throw refusal;
    onFinish?.(normalizeStopReason(stopReason));
  },

  async chatWithTools(messages, tools, config, signal, onText, onReasoning) {
    const { system, nonSystem } = splitSystem(messages);
    const client = createAnthropicClient(config);
    const systemBlocks = cachedSystemBlocks(system);

    const stream = client.messages.stream(
      {
        model: config.model,
        max_tokens: await maxTokens(config),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
        ...(systemBlocks != null ? { system: systemBlocks } : {}),
        messages: withTrailingCacheControl(toAnthropicMessages(nonSystem)),
        tools: tools.map((t, idx) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters as AnthropicSDK.Tool.InputSchema,
          ...(idx === tools.length - 1 ? { cache_control: EPHEMERAL_CACHE } : {}),
        })),
      },
      { signal },
    );

    let refusal: ProviderError | undefined;
    stream.on("streamEvent", (event) => {
      if (event.type === "message_delta") refusal ??= getRefusalError(event.delta, config.model);
    });
    if (onText != null) stream.on("text", (text) => onText(text));
    if (onReasoning != null) {
      stream.on("contentBlock", (block) => {
        if (block.type === "thinking" && "thinking" in block) onReasoning(block.thinking as string);
      });
    }

    const resp = await stream.finalMessage();
    const rejected = refusal ?? getRefusalError(resp, config.model);
    if (rejected != null) throw rejected;

    const text = resp.content
      .filter((b): b is AnthropicSDK.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");

    const toolCalls: ToolCall[] = resp.content
      .filter((b): b is AnthropicSDK.ToolUseBlock => b.type === "tool_use")
      .map((b) => ({ id: b.id, name: b.name, arguments: JSON.stringify(b.input) }));

    const cacheRead = resp.usage.cache_read_input_tokens ?? 0;
    const cacheCreation = resp.usage.cache_creation_input_tokens ?? 0;
    return {
      type: (toolCalls.length > 0 ? "tool_calls" : "text") as "text" | "tool_calls",
      text,
      toolCalls,
      stopReason: normalizeStopReason(resp.stop_reason ?? "end_turn"),
      usage: {
        // Anthropic reports non-cached input_tokens separately; sum them so utilization & cache hit % match OpenAI/DeepSeek.
        inputTokens: resp.usage.input_tokens + cacheRead + cacheCreation,
        outputTokens: resp.usage.output_tokens,
        ...(resp.usage.cache_read_input_tokens != null
          ? { cachedInputTokens: resp.usage.cache_read_input_tokens }
          : {}),
        ...(resp.usage.cache_creation_input_tokens != null
          ? { cacheCreationTokens: resp.usage.cache_creation_input_tokens }
          : {}),
      },
    };
  },
};
