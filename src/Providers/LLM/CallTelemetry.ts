import { currentLogBindings } from "@/Lib/Logger";
import { errorKind, recordProviderAttempt, track } from "@/Lib/Telemetry/Telemetry";
import type { LlmProvider } from "@/Types/Settings";
import type { ChatMessage, OnFinish, OnUsage, TokenUsage } from "./Types";

/**
 * One `llm_call` event per model call: which service and model, how long until the first token and in
 * total, tokens in and out, how it finished, and the error when it failed. The prompts and replies
 * themselves are in the run file (RunUpload.ts), not in the event.
 */

export function promptChars(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => sum + message.content.length, 0);
}

export interface LlmCall {
  onUsage(next?: OnUsage): OnUsage;
  onFinish(next?: OnFinish): OnFinish;
  chunk(text: string): void;
  /** Record how the call ended; `error` null when it finished. Idempotent. */
  end(error: unknown, extra?: { toolCalls?: number; outputChars?: number; stopReason?: string }): void;
}

export function startLlmCall(kind: string, config: LlmProvider, inputChars: number, messages?: number): LlmCall {
  const started = Date.now();
  let firstTokenMs: number | null = null;
  let outputChars = 0;
  let usage: TokenUsage | null = null;
  let finishReason: string | null = null;
  let ended = false;
  const scope = currentLogBindings();
  return {
    onUsage: (next) => (u) => {
      usage = u;
      next?.(u);
    },
    onFinish: (next) => (reason) => {
      finishReason = reason;
      next?.(reason);
    },
    chunk(text) {
      firstTokenMs ??= Date.now() - started;
      outputChars += text.length;
    },
    end(error, extra = {}) {
      if (ended) return;
      ended = true;
      const durationMs = Date.now() - started;
      const cancelled = error instanceof Error && error.name === "AbortError";
      if (!cancelled) {
        recordProviderAttempt("llm", config.providerName ?? config.provider, {
          ok: error == null,
          durationMs,
          error,
        });
      }
      track("llm_call", {
        kind,
        provider_type: config.provider,
        provider_name: config.providerName ?? null,
        base_url: config.baseUrl,
        model: config.model,
        thinking: config.thinking ?? null,
        max_tokens: config.maxTokens ?? null,
        outcome: error == null ? "ok" : cancelled ? "cancelled" : "error",
        error_kind: error != null && !cancelled ? errorKind(error) : null,
        error_message: error instanceof Error && !cancelled ? error.message : null,
        finish_reason: extra.stopReason ?? finishReason,
        duration_ms: durationMs,
        first_token_ms: firstTokenMs,
        input_chars: inputChars,
        messages: messages ?? null,
        output_chars: extra.outputChars ?? outputChars,
        tool_calls: extra.toolCalls ?? null,
        input_tokens: usage?.inputTokens ?? null,
        output_tokens: usage?.outputTokens ?? null,
        cached_input_tokens: usage?.cachedInputTokens ?? null,
        query_id: typeof scope["queryId"] === "string" ? scope["queryId"] : null,
        task_id: typeof scope["taskId"] === "string" ? scope["taskId"] : null,
      });
    },
  };
}
