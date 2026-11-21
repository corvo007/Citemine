/**
 * LLM provider facade — dispatches to OpenAI / Anthropic / Gemini via LlmAdapter interface.
 *
 * Public API:
 *   chatComplete          — non-streaming, collects full response
 *   streamChat            — simple system+user streaming
 *   streamChatWithHistory — full message history streaming (Writer agent)
 *   chatWithTools         — tool-calling with retry (DR agent loop)
 */

import { withRetry } from "@/Lib/Concurrency/Retry";
import { ProviderError, TimeoutError } from "@/Lib/Errors/ApiError";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import type { LlmProvider } from "@/Types/Settings";
import { wrapLlmError } from "./Errors";

// Global concurrency gate for LLM requests.
// Prevents 429 storms when multiple DR agents call chatWithTools simultaneously.
const llmGate = new Semaphore(3);
import { adapter as openai } from "./OpenAI";
import { adapter as anthropic } from "./Anthropic";
import { adapter as gemini } from "./Gemini";
import type {
  ChatMessage,
  ToolSpec,
  LlmToolResponse,
  OnTextChunk,
  OnReasoningChunk,
  OnUsage,
  LlmAdapter,
  OnFinish,
} from "./Types";

// Re-export everything consumers need
export { wrapLlmError } from "./Errors";
export {
  type ChatMessage,
  type ToolSpec,
  type ToolCall,
  type TokenUsage,
  type LlmToolResponse,
  type OnTextChunk,
  type OnReasoningChunk,
  type OnUsage,
  type LlmAdapter,
  toolSpecSchema,
  toolCallSchema,
  tokenUsageSchema,
  llmToolResponseSchema,
  chatMessageSchema,
} from "./Types";

// ── Provider dispatch ─────────────────────────────────────────

/**
 * Why a call whose signal fired must not return. The SDKs end a stream quietly when its signal aborts
 * (openai's and anthropic's `Stream` return on AbortError), so what arrived before is partial, never
 * the reply. The caller's cancel is an AbortError; a deadline (ours, or one the caller folded into its
 * signal) is a TimeoutError. Null while neither has fired.
 */
function cutShort(
  signal: AbortSignal | undefined,
  deadline: AbortSignal,
  config: LlmProvider,
  details?: Record<string, unknown>,
): Error | null {
  const reason: unknown = signal?.aborted === true ? signal.reason : undefined;
  if (signal?.aborted === true && !(reason instanceof Error && reason.name === "TimeoutError")) {
    const err = new Error(`${config.model}: LLM call cancelled`);
    err.name = "AbortError";
    return err;
  }
  if (signal?.aborted === true || deadline.aborted) {
    return new TimeoutError(`${config.model}: LLM call cut off by its deadline`, config.provider, details);
  }
  return null;
}

function getAdapter(provider: string): LlmAdapter {
  switch (provider) {
    case "anthropic":
      return anthropic;
    case "gemini":
      return gemini;
    case "openai":
      return openai;
    default:
      throw new ProviderError(`Unknown LLM provider type: ${provider}`, provider, false);
  }
}

// ── Non-streaming chat ────────────────────────────────────────

export async function chatComplete(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
  onUsage?: OnUsage,
): Promise<string> {
  return withRetry(
    async () => {
      const chunks: string[] = [];
      for await (const chunk of streamChat(systemPrompt, userMessage, config, signal, onUsage)) {
        chunks.push(chunk);
      }
      return chunks.join("");
    },
    { attempts: 3, baseDelayMs: 3000, label: "chatComplete", service: "llm", signal },
  );
}

// ── Simple streaming ──────────────────────────────────────────

export async function* streamChat(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
  onUsage?: OnUsage,
  onFinish?: OnFinish,
): AsyncGenerator<string, void, undefined> {
  const timeoutSignal = AbortSignal.timeout(600_000);
  const combined = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  try {
    yield* getAdapter(config.provider).stream(systemPrompt, userMessage, config, combined, onUsage, onFinish);
  } catch (err) {
    throw cutShort(signal, timeoutSignal, config) ?? wrapLlmError(err, config);
  }
  const cut = cutShort(signal, timeoutSignal, config);
  if (cut != null) throw cut;
}

// ── History streaming ─────────────────────────────────────────

export async function* streamChatWithHistory(
  messages: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
  onUsage?: OnUsage,
  onFinish?: OnFinish,
): AsyncGenerator<string, void, undefined> {
  const timeoutSignal = AbortSignal.timeout(600_000);
  const combined = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  try {
    yield* getAdapter(config.provider).streamHistory(messages, config, combined, onUsage, onFinish);
  } catch (err) {
    throw cutShort(signal, timeoutSignal, config) ?? wrapLlmError(err, config);
  }
  const cut = cutShort(signal, timeoutSignal, config);
  if (cut != null) throw cut;
}

// ── Tool calling with retry ───────────────────────────────────

const CHAT_ATTEMPT_TIMEOUT_MS = 10 * 60 * 1000;
const LLM_GATE_TIMEOUT_MS = 5 * 60 * 1000;

export async function chatWithTools(
  messages: ChatMessage[],
  tools: ToolSpec[],
  config: LlmProvider,
  signal?: AbortSignal,
  onTextChunk?: OnTextChunk,
  onReasoningChunk?: OnReasoningChunk,
): Promise<LlmToolResponse> {
  // 5-minute timeout for acquiring an LLM semaphore slot.
  // Under high concurrency (20+ DR agents), long retry cycles can hold slots
  // for 30+ minutes, starving all other agents → pipeline deadlock.
  const gateTimeout = AbortSignal.timeout(LLM_GATE_TIMEOUT_MS);
  const gateSignal = signal != null ? AbortSignal.any([signal, gateTimeout]) : gateTimeout;
  await llmGate.acquire(gateSignal);
  try {
    return await withRetry(
      async () => {
        const attemptTimeout = AbortSignal.timeout(CHAT_ATTEMPT_TIMEOUT_MS);
        const attemptSignal = signal != null ? AbortSignal.any([signal, attemptTimeout]) : attemptTimeout;
        let resp: LlmToolResponse;
        try {
          resp = await getAdapter(config.provider).chatWithTools(
            messages,
            tools,
            config,
            attemptSignal,
            onTextChunk,
            onReasoningChunk,
          );
        } catch (err) {
          throw cutShort(signal, attemptTimeout, config) ?? wrapLlmError(err, config);
        }
        // A response returned after the cancel or the attempt's timeout is partial, even if it already
        // holds text or tool-call fragments: a cut-off reply is not an answer and is not acted on.
        const cut = cutShort(signal, attemptTimeout, config, {
          partialTextChars: resp.text.length,
          partialToolCalls: resp.toolCalls.length,
          stopReason: resp.stopReason,
        });
        if (cut != null) throw cut;
        if (resp.text.trim().length === 0 && resp.toolCalls.length === 0) {
          throw new ProviderError(`${config.model}: LLM returned no text or tool calls`, config.provider, true, {
            stopReason: resp.stopReason,
          });
        }
        return resp;
      },
      {
        attempts: 3,
        baseDelayMs: 3000,
        label: "chatWithTools",
        service: "llm",
        signal,
      },
    );
  } finally {
    llmGate.release();
  }
}
