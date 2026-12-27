/**
 * LLM provider facade — dispatches to OpenAI / Anthropic / Gemini via LlmAdapter interface.
 *
 * Public API:
 *   chatComplete          — non-streaming, collects full response
 *   streamChat            — simple system+user streaming
 *   streamChatWithHistory — full message history streaming (Writer agent)
 *   chatWithTools         — tool-calling with retry (DR agent loop)
 */

import { abortableSleep, withRetry } from "@/Lib/Concurrency/Retry";
import { isApiError, ProviderError, TimeoutError } from "@/Lib/Errors/ApiError";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { log } from "@/Lib/Logger";
import type { LlmProvider } from "@/Types/Settings";
import { wrapLlmError } from "./Errors";
import { promptChars, startLlmCall } from "./CallTelemetry";

// Per-provider concurrency gate for tool-calling LLM requests (DR / follow-up agent loops).
// Prevents 429 storms on low-tier endpoints while letting high-quota providers run full parallel waves.
const DEFAULT_LLM_TOOL_CONCURRENCY = 8;
const llmGates = new Map<string, Semaphore>();

function llmGateFor(config: LlmProvider): Semaphore {
  const concurrency = config.concurrency ?? DEFAULT_LLM_TOOL_CONCURRENCY;
  const host = config.baseUrl.trim().replace(/\/+$/, "");
  const key = `${config.provider}|${host}|${config.providerName ?? ""}`;
  const existing = llmGates.get(key);
  if (existing != null) {
    if (existing.max !== concurrency) existing.resize(concurrency);
    return existing;
  }
  const created = new Semaphore(concurrency);
  llmGates.set(key, created);
  return created;
}

/** Per-provider circuit-breaker key so a 401/403 on one LLM service does not trip unrelated services. */
function llmHealthKey(config: LlmProvider): string {
  if (config.providerId != null && config.providerId.length > 0) return `llm:${config.providerId}`;
  const name = config.providerName?.trim();
  if (name != null && name.length > 0) return `llm:${config.provider}:${name}`;
  const host = config.baseUrl.trim().replace(/\/+$/, "");
  return `llm:${config.provider}:${host}`;
}
import { adapter as openai } from "./OpenAI";
import { adapter as anthropic } from "./Anthropic";
import { adapter as gemini } from "./Gemini";
import { splitTruncatedToolCalls } from "./Types";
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
  type OnFinish,
  type LlmAdapter,
  toolSpecSchema,
  toolCallSchema,
  tokenUsageSchema,
  llmToolResponseSchema,
  chatMessageSchema,
  allReplyToolCalls,
  assistantMessageFrom,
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
  onFinish?: OnFinish,
): Promise<string> {
  return withRetry(
    async () => {
      const chunks: string[] = [];
      for await (const chunk of streamChatOnce(systemPrompt, userMessage, config, signal, onUsage, onFinish)) {
        chunks.push(chunk);
      }
      return chunks.join("");
    },
    { attempts: 3, baseDelayMs: 3000, label: "chatComplete", service: llmHealthKey(config), signal },
  );
}

// ── Simple streaming ──────────────────────────────────────────

const STREAM_PRE_TOKEN_ATTEMPTS = 3;

function isRetryableStreamFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  if (err.name === "AbortError") return false;
  if (isApiError(err)) return err.retryable;
  return true;
}

async function* streamWithPreTokenRetry(
  runOnce: () => AsyncGenerator<string, void, undefined>,
  label: string,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  for (let attempt = 0; attempt < STREAM_PRE_TOKEN_ATTEMPTS; attempt++) {
    let yieldedText = false;
    try {
      for await (const chunk of runOnce()) {
        if (chunk.length > 0) yieldedText = true;
        yield chunk;
      }
      return;
    } catch (err) {
      const isLast = attempt === STREAM_PRE_TOKEN_ATTEMPTS - 1;
      if (yieldedText || signal?.aborted === true || isLast || !isRetryableStreamFailure(err)) {
        throw err;
      }
      const isRateLimited = isApiError(err) && err.code === "RATE_LIMITED";
      const baseDelay = isRateLimited ? 5_000 * 2 ** attempt : 2_000 * 2 ** attempt;
      const wait = isApiError(err) ? err.details?.["retryAfterMs"] : undefined;
      const retryAfter = typeof wait === "number" ? wait : 0;
      const delay = Math.min(30_000, Math.max(baseDelay, retryAfter) + Math.random() * 1_000);
      log.warn(
        { module: "Retry" },
        `${label} failed before first token (attempt ${attempt + 1}/${STREAM_PRE_TOKEN_ATTEMPTS}), retrying in ${delay.toFixed(0)}ms: ${err instanceof Error ? err.message : String(err)}`,
      );
      await abortableSleep(delay, signal);
    }
  }
}

async function* streamChatOnce(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
  onUsage?: OnUsage,
  onFinish?: OnFinish,
): AsyncGenerator<string, void, undefined> {
  const timeoutSignal = AbortSignal.timeout(600_000);
  const combined = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const call = startLlmCall("stream", config, systemPrompt.length + userMessage.length);
  try {
    for await (const chunk of getAdapter(config.provider).stream(
      systemPrompt,
      userMessage,
      config,
      combined,
      call.onUsage(onUsage),
      call.onFinish(onFinish),
    )) {
      call.chunk(chunk);
      yield chunk;
    }
  } catch (err) {
    const failure = cutShort(signal, timeoutSignal, config) ?? wrapLlmError(err, config);
    call.end(failure);
    throw failure;
  }
  const cut = cutShort(signal, timeoutSignal, config);
  call.end(cut);
  if (cut != null) throw cut;
}

export async function* streamChat(
  systemPrompt: string,
  userMessage: string,
  config: LlmProvider,
  signal?: AbortSignal,
  onUsage?: OnUsage,
  onFinish?: OnFinish,
): AsyncGenerator<string, void, undefined> {
  yield* streamWithPreTokenRetry(
    () => streamChatOnce(systemPrompt, userMessage, config, signal, onUsage, onFinish),
    `streamChat(${config.model})`,
    signal,
  );
}

// ── History streaming ─────────────────────────────────────────

async function* streamChatWithHistoryOnce(
  messages: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
  onUsage?: OnUsage,
  onFinish?: OnFinish,
): AsyncGenerator<string, void, undefined> {
  const timeoutSignal = AbortSignal.timeout(600_000);
  const combined = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const call = startLlmCall("stream_history", config, promptChars(messages), messages.length);
  try {
    for await (const chunk of getAdapter(config.provider).streamHistory(
      messages,
      config,
      combined,
      call.onUsage(onUsage),
      call.onFinish(onFinish),
    )) {
      call.chunk(chunk);
      yield chunk;
    }
  } catch (err) {
    const failure = cutShort(signal, timeoutSignal, config) ?? wrapLlmError(err, config);
    call.end(failure);
    throw failure;
  }
  const cut = cutShort(signal, timeoutSignal, config);
  call.end(cut);
  if (cut != null) throw cut;
}

export async function* streamChatWithHistory(
  messages: ChatMessage[],
  config: LlmProvider,
  signal?: AbortSignal,
  onUsage?: OnUsage,
  onFinish?: OnFinish,
): AsyncGenerator<string, void, undefined> {
  yield* streamWithPreTokenRetry(
    () => streamChatWithHistoryOnce(messages, config, signal, onUsage, onFinish),
    `streamChatWithHistory(${config.model})`,
    signal,
  );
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
  const gate = llmGateFor(config);
  const gateTimeout = AbortSignal.timeout(LLM_GATE_TIMEOUT_MS);
  const gateSignal = signal != null ? AbortSignal.any([signal, gateTimeout]) : gateTimeout;
  await gate.acquire(gateSignal);
  try {
    return await withRetry(
      async () => {
        const attemptTimeout = AbortSignal.timeout(CHAT_ATTEMPT_TIMEOUT_MS);
        const attemptSignal = signal != null ? AbortSignal.any([signal, attemptTimeout]) : attemptTimeout;
        const call = startLlmCall("tools", config, promptChars(messages), messages.length);
        let resp: LlmToolResponse;
        try {
          resp = await getAdapter(config.provider).chatWithTools(
            messages,
            tools,
            config,
            attemptSignal,
            (text) => {
              call.chunk(text);
              onTextChunk?.(text);
            },
            onReasoningChunk,
          );
        } catch (err) {
          const failure = cutShort(signal, attemptTimeout, config) ?? wrapLlmError(err, config);
          call.end(failure);
          throw failure;
        }
        if (resp.usage != null) call.onUsage()(resp.usage);
        resp = splitTruncatedToolCalls(resp);
        const truncatedCount = resp.truncatedToolCalls?.length ?? 0;
        const shape = {
          toolCalls: resp.toolCalls.length + truncatedCount,
          outputChars: resp.text.length,
          stopReason: resp.stopReason,
        };
        // A response returned after the cancel or the attempt's timeout is partial, even if it already
        // holds text or tool-call fragments: a cut-off reply is not an answer and is not acted on.
        const cut = cutShort(signal, attemptTimeout, config, {
          partialTextChars: resp.text.length,
          partialToolCalls: resp.toolCalls.length + truncatedCount,
          stopReason: resp.stopReason,
        });
        if (cut != null) {
          call.end(cut, shape);
          throw cut;
        }
        if (resp.text.trim().length === 0 && resp.toolCalls.length === 0 && truncatedCount === 0) {
          const empty = new ProviderError(
            `${config.model}: LLM returned no text or tool calls`,
            config.provider,
            true,
            {
              stopReason: resp.stopReason,
            },
          );
          call.end(empty, shape);
          throw empty;
        }
        call.end(null, shape);
        return resp;
      },
      {
        attempts: 3,
        baseDelayMs: 3000,
        label: "chatWithTools",
        service: llmHealthKey(config),
        signal,
      },
    );
  } finally {
    gate.release();
  }
}
