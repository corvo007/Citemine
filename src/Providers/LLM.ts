import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { withRetry } from "@/Lib/Retry";
import type { LlmProvider, EmbeddingConfig, RerankerConfig } from "@/Types/Settings";
import { z } from "zod";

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
        throw new Error(`Embedding error: ${response.status} ${await response.text()}`);
      }
      const data = (await response.json()) as { data: Array<{ embedding: number[] }> };
      const vec = data.data[0]?.embedding;
      if (vec == null) throw new Error("Embedding returned empty result");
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
    throw new Error("Embedding returned empty result");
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
      const { readFile } = await import("node:fs/promises");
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
          if (fallbackVec[0] == null) throw new Error("Fallback text embedding returned empty result");
          return fallbackVec[0];
        }
        throw new Error(`Visual embedding error: ${response.status} ${errText}`);
      }

      const data = (await response.json()) as { data: Array<{ embedding: number[] }> };
      const vector = data.data[0]?.embedding;
      if (vector == null) throw new Error("Visual embedding returned empty result");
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
        throw new Error(`Reranker API error: ${response.status} ${await response.text()}`);
      }

      const data = scoreResponseSchema.parse(await response.json());
      if (data.data.length !== documents.length) {
        throw new Error(`Reranker count mismatch: expected ${documents.length}, got ${data.data.length}`);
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
  switch (config.provider) {
    case "anthropic":
      yield* streamAnthropic(systemPrompt, userMessage, config, signal);
      break;
    case "gemini":
      yield* streamGemini(systemPrompt, userMessage, config, signal);
      break;
    default:
      yield* streamOpenAI(systemPrompt, userMessage, config, signal);
      break;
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
