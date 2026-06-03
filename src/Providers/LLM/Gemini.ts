import { GoogleGenAI, type Part } from "@google/genai";
import { randomUUID } from "node:crypto";
import { jsonrepair } from "jsonrepair";
import type { ChatMessage, ToolCall, LlmAdapter } from "./types";
import { toolArgsSchema } from "./types";

// ── Message conversion (shared) ───────────────────────────────

function toGeminiContents(nonSystem: ChatMessage[]) {
  return nonSystem.map((m) => {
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
    return {
      role: "user" as const,
      parts: [{ functionResponse: { name: m.role === "tool" ? m.name : "", response: { result: m.content } } }],
    };
  });
}

function splitSystem(messages: ChatMessage[]): { system: string; nonSystem: ChatMessage[] } {
  const systemMsg = messages.find((m) => m.role === "system");
  return { system: systemMsg?.content ?? "", nonSystem: messages.filter((m) => m.role !== "system") };
}

// ── Adapter ───────────────────────────────────────────────────

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage) {
    const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });
    const response = await ai.models.generateContentStream({
      model: config.model,
      contents: user,
      config: {
        systemInstruction: system,
        maxOutputTokens: config.maxTokens,
        temperature: config.temperature,
        abortSignal: signal,
      },
    });
    let lastUsage: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
    for await (const chunk of response) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      if (chunk.text != null && chunk.text.length > 0) yield chunk.text;
      if (chunk.usageMetadata != null) lastUsage = chunk.usageMetadata;
    }
    if (onUsage != null && lastUsage != null) {
      onUsage({ inputTokens: lastUsage.promptTokenCount ?? 0, outputTokens: lastUsage.candidatesTokenCount ?? 0 });
    }
  },

  async *streamHistory(messages, config, signal, onUsage) {
    const { system, nonSystem } = splitSystem(messages);
    const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });
    const response = await ai.models.generateContentStream({
      model: config.model,
      contents: toGeminiContents(nonSystem),
      config: {
        systemInstruction: system,
        maxOutputTokens: config.maxTokens,
        temperature: config.temperature,
        abortSignal: signal,
      },
    });
    let lastUsage: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
    for await (const chunk of response) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      if (chunk.text != null && chunk.text.length > 0) yield chunk.text;
      if (chunk.usageMetadata != null) lastUsage = chunk.usageMetadata;
    }
    if (onUsage != null && lastUsage != null) {
      onUsage({ inputTokens: lastUsage.promptTokenCount ?? 0, outputTokens: lastUsage.candidatesTokenCount ?? 0 });
    }
  },

  async chatWithTools(messages, tools, config, signal, onText) {
    const { system, nonSystem } = splitSystem(messages);
    const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });

    let textContent = "";
    const toolCalls: ToolCall[] = [];
    let finishReason = "STOP";
    let usageMeta: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;

    const stream = await ai.models.generateContentStream({
      model: config.model,
      contents: toGeminiContents(nonSystem),
      config: {
        systemInstruction: system,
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
          onText?.(t);
        }
        if ((p as Part).functionCall != null) {
          const fc = (p as Part).functionCall as { name: string; args: Record<string, unknown> };
          const raw = p as Record<string, unknown>;
          const sig = typeof raw["thoughtSignature"] === "string" ? raw["thoughtSignature"] : undefined;
          toolCalls.push({
            id: randomUUID(),
            name: fc.name,
            arguments: JSON.stringify(fc.args),
            thoughtSignature: sig,
          });
        }
      }
      if (candidate?.finishReason != null) finishReason = candidate.finishReason;
      if (chunk.usageMetadata != null) usageMeta = chunk.usageMetadata;
    }

    return {
      type: (toolCalls.length > 0 ? "tool_calls" : "text") as "text" | "tool_calls",
      text: textContent,
      toolCalls,
      stopReason: finishReason,
      usage: usageMeta
        ? {
            inputTokens: usageMeta.promptTokenCount ?? 0,
            outputTokens: usageMeta.candidatesTokenCount ?? 0,
            ...((usageMeta as Record<string, unknown>).cachedContentTokenCount != null
              ? { cachedInputTokens: (usageMeta as Record<string, unknown>).cachedContentTokenCount as number }
              : {}),
          }
        : undefined,
    };
  },
};
