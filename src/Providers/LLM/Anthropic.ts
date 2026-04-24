import AnthropicSDK from "@anthropic-ai/sdk";
import { jsonrepair } from "jsonrepair";
import type { ChatMessage, ToolCall, LlmAdapter } from "./types";
import { toolArgsSchema } from "./types";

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
            input: toolArgsSchema.parse(JSON.parse(jsonrepair(tc.arguments))),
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

// ── Adapter ───────────────────────────────────────────────────

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage) {
    const client = new AnthropicSDK({ apiKey: config.apiKey, baseURL: config.baseUrl });
    const stream = client.messages.stream(
      {
        model: config.model,
        system,
        messages: [{ role: "user", content: user }],
        max_tokens: config.maxTokens,
        temperature: config.temperature,
      },
      { signal },
    );
    for await (const event of stream) {
      if (signal != null && signal.aborted) return;
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      if (onUsage != null && event.type === "message_delta") {
        const raw = event as unknown as Record<string, unknown>;
        const usage = raw.usage as Record<string, number> | undefined;
        if (usage != null) {
          onUsage({
            inputTokens: usage.input_tokens ?? 0,
            outputTokens: usage.output_tokens ?? 0,
            ...(usage.cache_read_input_tokens != null ? { cachedInputTokens: usage.cache_read_input_tokens } : {}),
            ...(usage.cache_creation_input_tokens != null
              ? { cacheCreationTokens: usage.cache_creation_input_tokens }
              : {}),
          });
        }
      }
    }
  },

  async *streamHistory(messages, config, signal, onUsage) {
    const { system, nonSystem } = splitSystem(messages);
    const client = new AnthropicSDK({ apiKey: config.apiKey, baseURL: config.baseUrl });
    const stream = client.messages.stream(
      {
        model: config.model,
        system,
        messages: toAnthropicMessages(nonSystem),
        max_tokens: config.maxTokens,
        temperature: config.temperature,
      },
      { signal },
    );
    for await (const event of stream) {
      if (signal != null && signal.aborted) return;
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      if (onUsage != null && event.type === "message_delta") {
        const raw = event as unknown as Record<string, unknown>;
        const usage = raw.usage as Record<string, number> | undefined;
        if (usage != null) {
          onUsage({
            inputTokens: usage.input_tokens ?? 0,
            outputTokens: usage.output_tokens ?? 0,
            ...(usage.cache_read_input_tokens != null ? { cachedInputTokens: usage.cache_read_input_tokens } : {}),
            ...(usage.cache_creation_input_tokens != null
              ? { cacheCreationTokens: usage.cache_creation_input_tokens }
              : {}),
          });
        }
      }
    }
  },

  async chatWithTools(messages, tools, config, signal, onText, onReasoning) {
    const { system, nonSystem } = splitSystem(messages);
    const client = new AnthropicSDK({ baseURL: config.baseUrl, apiKey: config.apiKey });

    const stream = client.messages.stream(
      {
        model: config.model,
        max_tokens: config.maxTokens,
        temperature: config.temperature,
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

    if (onText != null) stream.on("text", (text) => onText(text));
    if (onReasoning != null) {
      stream.on("contentBlock", (block) => {
        if (block.type === "thinking" && "thinking" in block) onReasoning(block.thinking as string);
      });
    }

    const resp = await stream.finalMessage();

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
