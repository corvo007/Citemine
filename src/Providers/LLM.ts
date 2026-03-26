import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import { AuthError, RateLimitError, ProviderError, ServiceUnavailableError, BadRequestError } from "@/Lib/ApiError";
import type { LlmProvider } from "@/Types/Settings";
import type { ChatMessage } from "@/Providers/LLMTools";

const toolArgsSchema = z.record(z.string(), z.unknown());

/**
 * Map an LLM SDK error or HTTP status error to a structured ApiError.
 * All three SDKs (OpenAI, Anthropic, Gemini) attach `status` to their error objects.
 */
export function wrapLlmError(err: unknown, provider: string): Error {
  if (!(err instanceof Error)) return new ProviderError(String(err), provider);

  // SDK errors carry a `status` property
  const status =
    "status" in err && typeof (err as { status: unknown }).status === "number"
      ? (err as { status: number }).status
      : undefined;
  if (status !== undefined) {
    if (status === 401 || status === 403) return new AuthError(err.message, provider);
    if (status === 429) return new RateLimitError(err.message, provider);
    if (status === 400 || status === 422) return new BadRequestError(err.message, { provider });
    if (status >= 500) return new ServiceUnavailableError(err.message, provider);
    return new ProviderError(err.message, provider, true);
  }

  // Connection errors (no status = network-level failure)
  if (err.message.includes("ECONNREFUSED") || err.message.includes("ENOTFOUND")) {
    return new ServiceUnavailableError(`${provider}: service unreachable`, provider, { originalError: err.message });
  }

  // Pass through already-typed ApiError
  if ("code" in err && typeof (err as { code: unknown }).code === "string") return err;

  return new ProviderError(err.message, provider);
}

// --- Non-streaming Chat (collects full response) ---

/** Non-streaming chat completion — collects streamed chunks into a single string */
export async function chatComplete(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<string> {
  const chunks: string[] = [];
  for await (const chunk of streamChat(systemPrompt, userMessage, config, signal)) {
    chunks.push(chunk);
  }
  return chunks.join("");
}

// --- Streaming Chat (3 native providers) ---

/**
 * Stream chat completion via async generator.
 * Dispatches to OpenAI / Anthropic / Gemini native SDKs.
 */
export async function* streamChat(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  // Guard against hung streams: 5-minute hard timeout
  const timeoutSignal = AbortSignal.timeout(300_000);
  const combined = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  try {
    switch (config.provider) {
      case "anthropic":
        yield* streamAnthropic(systemPrompt, userMessage, config, combined);
        break;
      case "gemini":
        yield* streamGemini(systemPrompt, userMessage, config, combined);
        break;
      default:
        yield* streamOpenAI(systemPrompt, userMessage, config, combined);
        break;
    }
  } catch (err) {
    throw wrapLlmError(err, config.provider);
  }
}

async function* streamOpenAI(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const client = new OpenAI({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const stream = await client.chat.completions.create(
    {
      model: config.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
      max_tokens: config.maxTokens,
      temperature: config.temperature,
      stream: true,
    },
    { signal },
  );

  for await (const chunk of stream) {
    if (signal != null && signal.aborted) return;
    const delta = chunk.choices[0]?.delta?.content;
    if (delta !== undefined && delta !== null) {
      yield delta;
    }
  }
}

async function* streamAnthropic(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const client = new Anthropic({ apiKey: config.apiKey, baseURL: config.baseUrl });

  const stream = client.messages.stream(
    {
      model: config.model,
      system: systemPrompt,
      messages: [{ role: "user", content: userMessage }],
      max_tokens: config.maxTokens,
      temperature: config.temperature,
    },
    { signal },
  );

  for await (const event of stream) {
    if (signal != null && signal.aborted) return;
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      yield event.delta.text;
    }
  }
}

async function* streamGemini(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const ai = new GoogleGenAI({
    apiKey: config.apiKey,
    httpOptions: { baseUrl: config.baseUrl },
  });

  const response = await ai.models.generateContentStream({
    model: config.model,
    contents: userMessage,
    config: {
      systemInstruction: systemPrompt,
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
      abortSignal: signal,
    },
  });

  for await (const chunk of response) {
    if (signal != null && signal.aborted) return;
    if (chunk.text !== undefined && chunk.text.length > 0) {
      yield chunk.text;
    }
  }
}

// ── Streaming Chat with Full History (for Deep Research Writer) ──

/**
 * Stream chat completion from a full message history (ChatMessage[]).
 * Used by the Writer agent: after tool-calling rounds collect evidence,
 * the Writer switches to streaming mode for the final report.
 */
export async function* streamChatWithHistory(
  messages: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  // Guard against hung streams: 5-minute hard timeout
  const timeoutSignal = AbortSignal.timeout(300_000);
  const combined = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const systemMsg = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  try {
    switch (config.provider) {
      case "anthropic":
        yield* streamAnthropicHistory(systemMsg?.content ?? "", nonSystem, config, combined);
        break;
      case "gemini":
        yield* streamGeminiHistory(systemMsg?.content ?? "", nonSystem, config, combined);
        break;
      default:
        yield* streamOpenAIHistory(messages, config, combined);
        break;
    }
  } catch (err) {
    throw wrapLlmError(err, config.provider);
  }
}

async function* streamOpenAIHistory(
  messages: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const client = new OpenAI({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const oaiMessages: OpenAI.ChatCompletionMessageParam[] = messages.flatMap(
    (m): OpenAI.ChatCompletionMessageParam[] => {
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
    },
  );

  const stream = await client.chat.completions.create(
    {
      model: config.model,
      messages: oaiMessages,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
      stream: true,
    },
    { signal },
  );

  for await (const chunk of stream) {
    if (signal?.aborted) return;
    const delta = chunk.choices[0]?.delta?.content;
    if (delta != null) yield delta;
  }
}

async function* streamAnthropicHistory(
  systemPrompt: string,
  nonSystem: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const client = new Anthropic({ apiKey: config.apiKey, baseURL: config.baseUrl });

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

  const stream = client.messages.stream(
    {
      model: config.model,
      system: systemPrompt,
      messages: anthropicMsgs,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
    },
    { signal },
  );

  for await (const event of stream) {
    if (signal?.aborted) return;
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
  }
}

async function* streamGeminiHistory(
  systemPrompt: string,
  nonSystem: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const ai = new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { baseUrl: config.baseUrl } });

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
    return {
      role: "user" as const,
      parts: [{ functionResponse: { name: m.role === "tool" ? m.name : "", response: { result: m.content } } }],
    };
  });

  const response = await ai.models.generateContentStream({
    model: config.model,
    contents,
    config: {
      systemInstruction: systemPrompt,
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
      abortSignal: signal,
    },
  });

  for await (const chunk of response) {
    if (signal?.aborted) return;
    if (chunk.text != null && chunk.text.length > 0) yield chunk.text;
  }
}
