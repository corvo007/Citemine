import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, type Part } from "@google/genai";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import { withRetry } from "@/Lib/Retry";
import { wrapLlmError } from "@/Providers/LLM";
import { InternalError } from "@/Lib/ApiError";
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

// ── Main Entry Point ────────────────────────────────────────

export async function chatWithTools(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<LlmToolResponse> {
  return withRetry(
    () => {
      try {
        switch (config.provider) {
          case "anthropic":
            return callAnthropic(messages, tools, config, signal);
          case "gemini":
            return callGemini(messages, tools, config, signal);
          default:
            return callOpenAI(messages, tools, config, signal);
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

// ── OpenAI ──────────────────────────────────────────────────

async function callOpenAI(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<LlmToolResponse> {
  const client = new OpenAI({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const resp = await client.chat.completions.create(
    {
      model: config.model,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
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

  const choice = resp.choices[0];
  if (choice == null) throw new InternalError("OpenAI returned empty choices");
  const toolCalls: ToolCall[] = (choice.message.tool_calls ?? [])
    .filter((tc): tc is OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall => tc.type === "function")
    .map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: tc.function.arguments,
    }));

  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text: choice.message.content ?? "",
    toolCalls,
    stopReason: choice.finish_reason ?? "stop",
    usage: resp.usage
      ? { inputTokens: resp.usage.prompt_tokens, outputTokens: resp.usage.completion_tokens }
      : undefined,
  };
}

// ── Anthropic ───────────────────────────────────────────────

async function callAnthropic(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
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

  const resp = await client.messages.create(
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
    usage: { inputTokens: resp.usage.input_tokens, outputTokens: resp.usage.output_tokens },
  };
}

// ── Gemini ──────────────────────────────────────────────────

async function callGemini(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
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

  const resp = await ai.models.generateContent({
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

  const candidate = resp.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];

  const textContent = parts
    .filter((p: Part) => p.text != null)
    .map((p: Part) => p.text as string)
    .join("");
  const toolCalls: ToolCall[] = parts
    .filter((p: Part) => p.functionCall != null)
    .map((p: Part) => {
      const fc = p.functionCall as { name: string; args: Record<string, unknown> };
      const raw = p as Record<string, unknown>;
      const sig = typeof raw["thoughtSignature"] === "string" ? raw["thoughtSignature"] : undefined;
      return { id: randomUUID(), name: fc.name, arguments: JSON.stringify(fc.args), thoughtSignature: sig };
    });

  const usageMeta = resp.usageMetadata;
  return {
    type: toolCalls.length > 0 ? "tool_calls" : "text",
    text: textContent,
    toolCalls,
    stopReason: candidate?.finishReason ?? "STOP",
    usage: usageMeta
      ? { inputTokens: usageMeta.promptTokenCount ?? 0, outputTokens: usageMeta.candidatesTokenCount ?? 0 }
      : undefined,
  };
}
