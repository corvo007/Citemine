import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { readFile } from "node:fs/promises";
import { withRetry } from "@/Lib/Retry";
import {
  AuthError,
  RateLimitError,
  ProviderError,
  InternalError,
  ServiceUnavailableError,
  BadRequestError,
} from "@/Lib/ApiError";
import type { LlmProvider, EmbeddingConfig, RerankerConfig } from "@/Types/Settings";
import type { ChatMessage } from "@/Providers/LLMTools";
import { z } from "zod";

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

/** Wrap a fetch response status into the appropriate ApiError for embed/reranker calls. */
function throwForStatus(status: number, body: string, service: string): never {
  if (status === 401 || status === 403) throw new AuthError(`${service}: ${body}`, service);
  if (status === 429) throw new RateLimitError(`${service}: ${body}`, service);
  if (status >= 500) throw new ServiceUnavailableError(`${service}: ${body}`, service);
  throw new ProviderError(`${service} error: ${status} ${body}`, service);
}

/** Build headers with optional Bearer auth for embedding/reranker API calls */
function authHeaders(apiKey: string | undefined): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey != null && apiKey.length > 0) h["Authorization"] = `Bearer ${apiKey}`;
  return h;
}

/**
 * Batch-embed texts using messages format (same vector space as visual embeddings).
 * Sends concurrent requests — GPU batches them internally.
 */
export async function embedTexts(texts: string[], config: EmbeddingConfig, signal?: AbortSignal): Promise<number[][]> {
  const CONCURRENT = 16; // GPU handles internal batching via continuous batching
  const results: number[][] = new Array(texts.length);

  for (let i = 0; i < texts.length; i += CONCURRENT) {
    const batch = texts.slice(i, i + CONCURRENT);
    const promises = batch.map(async (text, j) => {
      // Compose caller signal with per-request timeout
      const fetchSignal =
        signal != null
          ? AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)])
          : AbortSignal.timeout(config.timeoutMs);
      const response = await fetch(`${config.baseUrl}/embeddings`, {
        method: "POST",
        headers: authHeaders(config.apiKey),
        signal: fetchSignal,
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: "user", content: [{ type: "text", text }] }],
        }),
      });
      if (!response.ok) {
        throwForStatus(response.status, await response.text(), "embedding");
      }
      const data = (await response.json()) as { data: Array<{ embedding: number[] }> };
      const vec = data.data[0]?.embedding;
      if (vec == null) throw new InternalError("Embedding returned empty result");
      results[i + j] = vec;
    });
    await Promise.all(promises);
  }

  return results;
}

/** Embed a single text (with retry) */
export async function embedText(text: string, config: EmbeddingConfig): Promise<number[]> {
  const results = await withRetry(() => embedTexts([text], config), {
    label: "embedText",
  });
  const vector = results[0];
  if (vector === undefined) {
    throw new InternalError("Embedding returned empty result");
  }
  return vector;
}

/**
 * Embed an image+text pair using Qwen3-VL-Embedding multimodal API.
 * Uses the /v1/embeddings endpoint with chat-style input containing image_url.
 * Falls back to text-only embedding if the image cannot be loaded.
 */
export async function embedVisual(text: string, imagePath: string, config: EmbeddingConfig): Promise<number[]> {
  return withRetry(
    async () => {
      const imageBytes = await readFile(imagePath);
      const base64 = imageBytes.toString("base64");
      const ext = imagePath.split(".").pop()?.toLowerCase() ?? "png";
      const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext}`;
      const dataUrl = `data:${mime};base64,${base64}`;

      // vLLM Qwen3-VL-Embedding accepts chat-format messages in the embeddings endpoint
      const response = await fetch(`${config.baseUrl}/embeddings`, {
        method: "POST",
        headers: authHeaders(config.apiKey),
        signal: AbortSignal.timeout(config.timeoutMs),
        body: JSON.stringify({
          model: config.model,
          messages: [
            {
              role: "user",
              content: [
                { type: "image_url", image_url: { url: dataUrl } },
                { type: "text", text: text.length > 0 ? text : "Describe this figure." },
              ],
            },
          ],
        }),
      });

      if (!response.ok) {
        // Fallback to text-only if multimodal not supported
        const errText = await response.text();
        if (response.status === 400 || response.status === 422) {
          console.warn(`[Embed] Visual embedding not supported, falling back to text: ${errText.slice(0, 100)}`);
          const fallbackVec = await embedTexts([text.length > 0 ? text : `[Figure] ${imagePath}`], config);
          if (fallbackVec[0] == null) throw new InternalError("Fallback text embedding returned empty result");
          return fallbackVec[0];
        }
        throwForStatus(response.status, errText, "visual embedding");
      }

      const data = (await response.json()) as { data: Array<{ embedding: number[] }> };
      const vector = data.data[0]?.embedding;
      if (vector == null) throw new InternalError("Visual embedding returned empty result");
      return vector;
    },
    { label: "visual embedding", attempts: 2, baseDelayMs: 2000 },
  );
}

// --- Reranker (vLLM /v1/score) ---

const scoreResponseSchema = z
  .object({
    data: z.array(
      z
        .object({
          index: z.number(),
          score: z.number(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

/** Score query-document pairs via vLLM reranker (with retry) */
export async function rerankCandidates(
  query: string,
  documents: string[],
  config: RerankerConfig,
  signal?: AbortSignal,
): Promise<number[]> {
  return withRetry(
    async () => {
      const fetchSignal =
        signal != null
          ? AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)])
          : AbortSignal.timeout(config.timeoutMs);
      const response = await fetch(`${config.baseUrl}/score`, {
        method: "POST",
        headers: authHeaders(config.apiKey),
        signal: fetchSignal,
        body: JSON.stringify({
          model: config.model,
          text_1: query,
          text_2: documents,
        }),
      });

      if (!response.ok) {
        throwForStatus(response.status, await response.text(), "reranker");
      }

      const data = scoreResponseSchema.parse(await response.json());
      if (data.data.length !== documents.length) {
        throw new InternalError(`Reranker count mismatch: expected ${documents.length}, got ${data.data.length}`);
      }
      return data.data.sort((a, b) => a.index - b.index).map((d) => d.score);
    },
    { label: "reranker", signal },
  );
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
            input: JSON.parse(tc.arguments) as Record<string, unknown>,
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
          parts.push({ functionCall: { name: tc.name, args: JSON.parse(tc.arguments) as Record<string, unknown> } });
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
