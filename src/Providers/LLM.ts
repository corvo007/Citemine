import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { withRetry } from "@/Lib/Retry";
import type { LlmProvider, EmbeddingConfig, RerankerConfig } from "@/Types/Settings";

/** Batch-embed texts, returns number[][] for LanceDB Bun compatibility */
export async function embedTexts(texts: string[], config: EmbeddingConfig): Promise<number[][]> {
  const client = new OpenAI({
    baseURL: config.baseUrl,
    apiKey: config.apiKey ?? "dummy",
  });

  const response = await client.embeddings.create({
    model: config.model,
    input: texts,
  });

  return response.data.map((item) => item.embedding);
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

// --- Reranker (vLLM /v1/score) ---

interface ScoreResponse {
  data: Array<{ index: number; score: number }>;
}

/** Score query-document pairs via vLLM reranker (with retry) */
export async function rerankCandidates(query: string, documents: string[], config: RerankerConfig): Promise<number[]> {
  return withRetry(
    async () => {
      const response = await fetch(`${config.baseUrl}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model,
          text_1: query,
          text_2: documents,
        }),
      });

      if (!response.ok) {
        throw new Error(`Reranker API error: ${response.status} ${await response.text()}`);
      }

      const data = (await response.json()) as ScoreResponse;
      if (data.data.length !== documents.length) {
        throw new Error(`Reranker count mismatch: expected ${documents.length}, got ${data.data.length}`);
      }
      return data.data.map((d) => d.score);
    },
    { label: "reranker" },
  );
}

// --- Non-streaming Chat (collects full response) ---

/** Non-streaming chat completion — collects streamed chunks into a single string */
export async function chatComplete(systemPrompt: string, userMessage: string, config: LlmProvider): Promise<string> {
  const chunks: string[] = [];
  for await (const chunk of streamChat(systemPrompt, userMessage, config)) {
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
): AsyncGenerator<string, void, undefined> {
  switch (config.provider) {
    case "anthropic":
      yield* streamAnthropic(systemPrompt, userMessage, config);
      break;
    case "gemini":
      yield* streamGemini(systemPrompt, userMessage, config);
      break;
    default:
      yield* streamOpenAI(systemPrompt, userMessage, config);
      break;
  }
}

async function* streamOpenAI(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
): AsyncGenerator<string, void, undefined> {
  const client = new OpenAI({ baseURL: config.baseUrl, apiKey: config.apiKey });

  const stream = await client.chat.completions.create({
    model: config.model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    max_tokens: config.maxTokens,
    temperature: config.temperature,
    stream: true,
  });

  for await (const chunk of stream) {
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
): AsyncGenerator<string, void, undefined> {
  const client = new Anthropic({ apiKey: config.apiKey });

  const stream = client.messages.stream({
    model: config.model,
    system: systemPrompt,
    messages: [{ role: "user", content: userMessage }],
    max_tokens: config.maxTokens,
    temperature: config.temperature,
  });

  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      yield event.delta.text;
    }
  }
}

async function* streamGemini(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
): AsyncGenerator<string, void, undefined> {
  const ai = new GoogleGenAI({ apiKey: config.apiKey });

  const response = await ai.models.generateContentStream({
    model: config.model,
    contents: userMessage,
    config: {
      systemInstruction: systemPrompt,
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
    },
  });

  for await (const chunk of response) {
    if (chunk.text !== undefined && chunk.text.length > 0) {
      yield chunk.text;
    }
  }
}
