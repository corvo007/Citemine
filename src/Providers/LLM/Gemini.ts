import { GoogleGenAI, type Part } from "@google/genai";
import { randomUUID } from "node:crypto";
import type { ChatMessage, ToolCall, LlmAdapter } from "./Types";
import { parseToolArgs, normalizeStopReason } from "./Types";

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
            functionCall: { name: tc.name, args: parseToolArgs(tc.arguments) },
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

function normalizeToolName(name: string, allowedToolNames: ReadonlySet<string>): string {
  if (allowedToolNames.has(name)) return name;

  const proxyPrefix = "default_api:";
  if (name.startsWith(proxyPrefix)) {
    const unprefixed = name.slice(proxyPrefix.length);
    if (allowedToolNames.has(unprefixed)) return unprefixed;
  }

  return name;
}

// ── Adapter ───────────────────────────────────────────────────

export const adapter: LlmAdapter = {
  async *stream(system, user, config, signal, onUsage, onFinish) {
    const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });
    const response = await ai.models.generateContentStream({
      model: config.model,
      contents: user,
      config: {
        systemInstruction: system,
        ...(config.maxTokens != null ? { maxOutputTokens: config.maxTokens } : {}),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
        abortSignal: signal,
      },
    });
    let lastUsage: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
    let finishReason = "";
    for await (const chunk of response) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      if (chunk.text != null && chunk.text.length > 0) yield chunk.text;
      if (chunk.usageMetadata != null) lastUsage = chunk.usageMetadata;
      const reason = chunk.candidates?.[0]?.finishReason;
      if (reason != null) finishReason = String(reason);
    }
    if (onUsage != null && lastUsage != null) {
      onUsage({ inputTokens: lastUsage.promptTokenCount ?? 0, outputTokens: lastUsage.candidatesTokenCount ?? 0 });
    }
    onFinish?.(normalizeStopReason(finishReason));
  },

  async *streamHistory(messages, config, signal, onUsage, onFinish) {
    const { system, nonSystem } = splitSystem(messages);
    const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });
    const response = await ai.models.generateContentStream({
      model: config.model,
      contents: toGeminiContents(nonSystem),
      config: {
        systemInstruction: system,
        ...(config.maxTokens != null ? { maxOutputTokens: config.maxTokens } : {}),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
        abortSignal: signal,
      },
    });
    let lastUsage: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
    let finishReason = "";
    for await (const chunk of response) {
      if (signal != null && signal.aborted) {
        const e = new Error("LLM stream aborted");
        e.name = "AbortError";
        throw e;
      }
      if (chunk.text != null && chunk.text.length > 0) yield chunk.text;
      if (chunk.usageMetadata != null) lastUsage = chunk.usageMetadata;
      const reason = chunk.candidates?.[0]?.finishReason;
      if (reason != null) finishReason = String(reason);
    }
    if (onUsage != null && lastUsage != null) {
      onUsage({ inputTokens: lastUsage.promptTokenCount ?? 0, outputTokens: lastUsage.candidatesTokenCount ?? 0 });
    }
    onFinish?.(normalizeStopReason(finishReason));
  },

  async chatWithTools(messages, tools, config, signal, onText) {
    const { system, nonSystem } = splitSystem(messages);
    const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });
    const allowedToolNames = new Set(tools.map((tool) => tool.name));
    const toolCalls: ToolCall[] = [];

    // Function-call arguments arrive as incremental JSON in the streaming API.
    // Some Gemini-compatible proxies truncate that JSON while the Google SDK is
    // assembling it, causing the SDK to throw before the adapter can inspect or
    // repair the partial call. The non-streaming endpoint returns one complete
    // response, so tool-call parsing remains atomic. Prose-only adapter methods
    // above continue to stream normally.
    const response = await ai.models.generateContent({
      model: config.model,
      contents: toGeminiContents(nonSystem),
      config: {
        systemInstruction: system,
        ...(config.maxTokens != null ? { maxOutputTokens: config.maxTokens } : {}),
        ...(config.temperature != null ? { temperature: config.temperature } : {}),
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

    const candidate = response.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    let textContent = "";
    for (const p of parts) {
      if ((p as Part).text != null) {
        textContent += (p as Part).text as string;
      }
      if ((p as Part).functionCall != null) {
        const fc = (p as Part).functionCall;
        if (fc?.name == null) throw new Error("Gemini returned a function call without a name");
        const raw = p as Record<string, unknown>;
        const sig = typeof raw["thoughtSignature"] === "string" ? raw["thoughtSignature"] : undefined;
        toolCalls.push({
          id: fc.id ?? randomUUID(),
          name: normalizeToolName(fc.name, allowedToolNames),
          arguments: JSON.stringify(fc.args ?? {}),
          thoughtSignature: sig,
        });
      }
    }
    if (textContent.length > 0) onText?.(textContent);

    const usageMeta = response.usageMetadata;

    return {
      type: (toolCalls.length > 0 ? "tool_calls" : "text") as "text" | "tool_calls",
      text: textContent,
      toolCalls,
      stopReason: normalizeStopReason(String(candidate?.finishReason ?? "STOP")),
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
