import AnthropicSDK from "@anthropic-ai/sdk";
import { z } from "zod";
import { ProviderError } from "@/Lib/ApiError";
import type { ChatMessage, ToolCall, LlmAdapter, OnUsage } from "./Types";
import { parseToolArgs } from "./Types";
import type { LlmProvider } from "@/Types/Settings";

const modelTokenLimitSchema = z.object({ max_tokens: z.number().int().positive() });
const modelTokenLimits = new Map<string, number>();

/** Messages requires max_tokens. An unset choice uses the model limit published by this service. */
async function maxTokens(client: AnthropicSDK, config: LlmProvider, signal?: AbortSignal): Promise<number> {
  if (config.maxTokens != null) return config.maxTokens;
  const key = JSON.stringify([config.baseUrl, config.apiKey, config.model]);
  const cached = modelTokenLimits.get(key);
  if (cached != null) return cached;
  const model = await client.models.retrieve(config.model, {}, { signal });
  const limit = modelTokenLimitSchema.safeParse(model);
  if (!limit.success) {
    throw new ProviderError(
      `${config.model}: Anthropic requires max_tokens, but this service does not publish its model limit. Set Max tokens in LLM Services.`,
      "anthropic",
      false,
    );
  }
  modelTokenLimits.set(key, limit.data.max_tokens);
  return limit.data.max_tokens;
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
  onUsage({
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens,
    ...(u.cache_read_input_tokens != null ? { cachedInputTokens: u.cache_read_input_tokens } : {}),
    ...(u.cache_creation_input_tokens != null ? { cacheCreationTokens: u.cache_creation_input_tokens } : {}),
  });
}

// ── Adapter ───────────────────────────────────────────────────

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage, onFinish) {
    const client = new AnthropicSDK({ apiKey: config.apiKey, baseURL: config.baseUrl });
    const stream = client.messages.stream(
      {
        model: config.model,
        system,
        messages: [{ role: "user", content: user }],
        max_tokens: await maxTokens(client, config, signal),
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
    onFinish?.(stopReason);
  },

  async *streamHistory(messages, config, signal, onUsage, onFinish) {
    const { system, nonSystem } = splitSystem(messages);
    const client = new AnthropicSDK({ apiKey: config.apiKey, baseURL: config.baseUrl });
    const stream = client.messages.stream(
      {
        model: config.model,
        system,
        messages: toAnthropicMessages(nonSystem),
        max_tokens: await maxTokens(client, config, signal),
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
    onFinish?.(stopReason);
  },

  async chatWithTools(messages, tools, config, signal, onText, onReasoning) {
    const { system, nonSystem } = splitSystem(messages);
    const client = new AnthropicSDK({ baseURL: config.baseUrl, apiKey: config.apiKey });

    const stream = client.messages.stream(
      {
        model: config.model,
        max_tokens: await maxTokens(client, config, signal),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
        system,
        messages: toAnthropicMessages(nonSystem),
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters as AnthropicSDK.Tool.InputSchema,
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

    return {
      type: (toolCalls.length > 0 ? "tool_calls" : "text") as "text" | "tool_calls",
      text,
      toolCalls,
      stopReason: resp.stop_reason ?? "end_turn",
      usage: {
        inputTokens: resp.usage.input_tokens,
        outputTokens: resp.usage.output_tokens,
        ...("cache_read_input_tokens" in resp.usage
          ? { cachedInputTokens: (resp.usage as unknown as Record<string, number>).cache_read_input_tokens }
          : {}),
        ...("cache_creation_input_tokens" in resp.usage
          ? { cacheCreationTokens: (resp.usage as unknown as Record<string, number>).cache_creation_input_tokens }
          : {}),
      },
    };
  },
};
