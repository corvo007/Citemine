import { activeRunId, recordRunLlm } from "@/Lib/Telemetry/RunAccumulator";
import { recordProviderAttempt } from "@/Lib/Telemetry/Telemetry";
import type { LlmProvider } from "@/Types/Settings";
import type { ChatMessage, OnFinish, OnUsage, TokenUsage } from "./Types";

/**
 * Per-call LLM telemetry: updates aggregated `provider_attempts` counters and accumulates token /
 * TTFT / call counts into the active run (`RunAccumulator.ts`) for end-of-run reporting.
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

export function startLlmCall(_kind: string, config: LlmProvider, _inputChars: number, _messages?: number): LlmCall {
  const started = Date.now();
  let firstTokenMs: number | null = null;
  let usage: TokenUsage | null = null;
  let ended = false;
  const runId = activeRunId();
  return {
    onUsage: (next) => (u) => {
      usage = u;
      next?.(u);
    },
    onFinish: (next) => (reason) => {
      next?.(reason);
    },
    chunk() {
      firstTokenMs ??= Date.now() - started;
    },
    end(error) {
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
      if (runId != null) {
        recordRunLlm(runId, {
          durationMs,
          firstTokenMs,
          inputTokens: usage?.inputTokens ?? null,
          outputTokens: usage?.outputTokens ?? null,
          cachedInputTokens: usage?.cachedInputTokens ?? null,
          ok: error == null,
          cancelled,
        });
      }
    },
  };
}
