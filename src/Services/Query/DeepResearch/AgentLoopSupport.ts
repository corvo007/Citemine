/** Helpers around the DR agent loop: LLM gate retries, finishing a cut-off reply, tool error text, todo reminders and run stats. */

import { type ChatMessage, type ToolCall, type LlmToolResponse } from "@/Providers/LLM";
import { z } from "zod";
import type { TodoItem } from "@/Services/Query/DeepResearch/TodoState";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { isRetryable } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import type { AgentLoopStats } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { joinContinuation, resumePoint } from "@/Lib/Models/TruncatedReply";
import { buildProseContinuationPrompt } from "@/Services/Query/DeepResearch/Prompts";

const LLM_GATE_RETRIES = 2;
const LLM_GATE_RETRY_DELAY_MS = 30_000;
// chatWithTools makes three attempts about 10-15 s apart. A provider outage longer than that ended
// the 2026-10-19 semaglutide DR after 66 minutes of research. The agent keeps its messages in
// memory, so it waits the outage out instead, without holding an LLM slot.
const LLM_OUTAGE_WAITS_MS = [60_000, 120_000];

/** An outage wait as the page shows it: which wait of how many, how long, and the provider's error. */
export interface OutageWait {
  attempt: number;
  attempts: number;
  seconds: number;
  error: string;
}

/** Call chatWithTools with step-level waits. If the LLM semaphore can't be acquired within
 *  5 minutes (gate timeout), wait 30s and retry — releasing the queue slot so other agents can
 *  proceed. If the provider still fails with a retryable error after chatWithTools' own retries,
 *  wait for an outage to pass, telling `onOutageWait` (minutes with no word left the agent looking
 *  stuck). Distinguishes both from user abort. */
export async function callWithGateRetry(
  fn: () => Promise<LlmToolResponse>,
  signal: AbortSignal | undefined,
  agentId: string,
  onOutageWait?: (wait: OutageWait) => void,
): Promise<LlmToolResponse> {
  let gateAttempt = 0;
  let outageAttempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted === true) throw err;
      const isGateTimeout = err instanceof Error && err.name === "AbortError";
      let delayMs: number | undefined;
      if (isGateTimeout) {
        gateAttempt++;
        if (gateAttempt <= LLM_GATE_RETRIES) delayMs = LLM_GATE_RETRY_DELAY_MS;
      } else if (isRetryable(err)) {
        delayMs = LLM_OUTAGE_WAITS_MS[outageAttempt];
        outageAttempt++;
      }
      if (delayMs == null) throw err;
      const reason = errorText(err);
      log.warn(
        { module: "AgentLoop" },
        isGateTimeout
          ? `${agentId} LLM gate timeout (attempt ${gateAttempt}/${LLM_GATE_RETRIES}), retrying in ${delayMs / 1000}s`
          : `${agentId} LLM provider still failing after retries (wait ${outageAttempt}/${LLM_OUTAGE_WAITS_MS.length}), retrying in ${delayMs / 1000}s: ${reason}`,
      );
      if (!isGateTimeout) {
        onOutageWait?.({
          attempt: outageAttempt,
          attempts: LLM_OUTAGE_WAITS_MS.length,
          seconds: delayMs / 1000,
          error: reason,
        });
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });
    }
  }
}

// ── Error formatting ─────────────────────────────────────

/** Format tool errors for LLM consumption — ZodError gets special treatment with actionable hints. */
export function formatToolError(call: ToolCall, err: unknown): string {
  if (err instanceof z.ZodError) {
    const issues = err.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
        return `- ${path}: ${issue.message}`;
      })
      .join("\n");
    // Show what the agent actually sent (truncated) so it can spot typos
    const input = call.arguments.length > 300 ? call.arguments.slice(0, 300) + "..." : call.arguments;
    return `ERROR: Invalid parameters for ${call.name}.\nYour input: ${input}\nValidation errors:\n${issues}\nFix the parameters and retry.`;
  }
  const message = err instanceof Error ? err.message : String(err);
  return `ERROR: ${message}. You may retry with different parameters or try a different approach.`;
}

/** Error returned to the model when a tool call's arguments were cut off at the output token limit. */
export function formatTruncatedToolError(call: ToolCall, outputTokens?: number): string {
  const limitNote =
    outputTokens != null && outputTokens > 0 ? ` after ${outputTokens.toLocaleString()} output tokens` : "";
  return (
    `ERROR: Your previous response hit the output token limit${limitNote} while generating arguments for ${call.name}, ` +
    `so this call was NOT executed. Retry ${call.name} with shorter arguments or split the work into smaller tool calls.`
  );
}

/** Format a compact tool summary label for logs and traces, tagging any truncated tool calls. */
export function formatReplyToolSummary(resp: LlmToolResponse): string {
  const parts = [
    ...resp.toolCalls.map((tc) => tc.name),
    ...(resp.truncatedToolCalls ?? []).map((tc) => `${tc.name}(truncated)`),
  ];
  return parts.length > 0 ? parts.join("+") : "(text)";
}

/** Record truncated tool calls as non-executed ERROR tool results so history stays valid and the model can retry. */
export function appendTruncatedToolErrors(
  truncatedCalls: ToolCall[],
  messages: ChatMessage[],
  toolNames: string[],
  consecutiveErrors: Array<{ tool: string; error: string }>,
  agentId: string,
  stepNum: number,
  outputTokens: number,
): void {
  for (const call of truncatedCalls) {
    toolNames.push(`${call.name}(truncated)`);
    const errMsg = formatTruncatedToolError(call, outputTokens);
    log.warn(
      { module: "AgentLoop" },
      `${agentId} step ${stepNum}: tool call "${call.name}" truncated at output limit (${outputTokens.toLocaleString()} out) — not executed`,
    );
    messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: errMsg });
    consecutiveErrors.push({ tool: call.name, error: errMsg.slice(0, 100) });
  }
}

// ── Todo helpers ──────────────────────────────────────────

export function getBudgetTier(step: number, maxSteps: number): "HIGH" | "MEDIUM" | "LOW" | "CRITICAL" {
  const remaining = (maxSteps - step) / maxSteps;
  if (remaining >= 0.7) return "HIGH";
  if (remaining >= 0.3) return "MEDIUM";
  if (remaining >= 0.1) return "LOW";
  return "CRITICAL";
}

export function formatTodoStatus(items: TodoItem[]): string {
  const lines = items.map((i) => {
    switch (i.status) {
      case "done":
        return `- [x] ${i.id}: ${i.description} (done)`;
      case "skipped":
        return `- [~] ${i.id}: ${i.description} (skipped: ${i.skipReason ?? "no reason"})`;
      case "in_progress":
        return `- [>] ${i.id}: ${i.description} (in_progress, ${i.stepsSpent} steps spent)`;
      default:
        return `- [ ] ${i.id}: ${i.description} (pending)`;
    }
  });
  return `## Current Todo Status\n${lines.join("\n")}`;
}

/**
 * Append a user-role message, merging into the trailing user message when it has not yet been
 * sent to the LLM (`messages.length > immutableCount`). Preserves prefix-cache immutability (#50)
 * while preventing consecutive user messages across reminders, nudges, and compaction seams.
 */
export function appendUserMessage(messages: ChatMessage[], content: string, immutableCount: number): void {
  const last = messages.at(-1);
  if (messages.length > immutableCount && last?.role === "user") {
    messages[messages.length - 1] = { role: "user", content: `${last.content}\n\n${content}` };
    return;
  }
  messages.push({ role: "user", content });
}

/** Append todo status as a new tail message (or merge with unsent tail user reminders) — never mutate sent messages.
 *  DeepSeek prefix cache is exact-match: mutating messages[i] invalidates all tokens from i onward.
 *  Caller already deduplicates via lastTodoStateKey — this is only called when state changed. */
export function injectTodoReminder(messages: ChatMessage[], todoMsg: string, immutableCount?: number): void {
  appendUserMessage(messages, `SYSTEM: Todo Status\n${todoMsg}`, immutableCount ?? messages.length);
}

export function finalizeStats(
  stats: AgentLoopStats,
  caps: { inputCostPer1k: number; outputCostPer1k: number } | null,
): void {
  if (caps != null && (caps.inputCostPer1k > 0 || caps.outputCostPer1k > 0)) {
    stats.estimatedCost =
      (stats.totalInputTokens * caps.inputCostPer1k + stats.totalOutputTokens * caps.outputCostPer1k) / 1000;
  }
}

export function logStats(agentId: string, stats: AgentLoopStats, tracer?: Tracer, tid?: number): void {
  const totalTokens = stats.totalInputTokens + stats.totalOutputTokens;
  const utilStr =
    stats.peakUtilization != null
      ? `, peak ctx ${(stats.peakUtilization * 100).toFixed(1)}%` +
        (stats.contextWindow != null ? ` of ${(stats.contextWindow / 1000).toFixed(0)}K` : "")
      : "";
  const cacheStr =
    stats.cachedInputTokens > 0
      ? `, cache hit ${((stats.cachedInputTokens / stats.totalInputTokens) * 100).toFixed(0)}% (${stats.cachedInputTokens.toLocaleString()} cached, ${stats.cacheCreationTokens.toLocaleString()} created)`
      : "";
  const costStr = stats.estimatedCost != null ? `, ~$${stats.estimatedCost.toFixed(4)}` : "";
  log.info(
    { module: "AgentLoop" },
    `${agentId} done: ${stats.steps} steps, ${stats.toolCalls} tool calls, ` +
      `${stats.totalInputTokens.toLocaleString()} in + ${stats.totalOutputTokens.toLocaleString()} out = ` +
      `${totalTokens.toLocaleString()} tokens, ${(stats.totalDurationMs / 1000).toFixed(1)}s${utilStr}${cacheStr}${costStr}`,
  );

  if (tracer != null && stats.stepTimings.length > 0 && tid != null) {
    const loopEnd = Date.now();
    const loopStart = loopEnd - stats.totalDurationMs;
    tracer.addCompletedSpan(`dr:${agentId}`, loopStart, stats.totalDurationMs, {
      kind: "chain",
      pid: PID.DR_AGENTS,
      tid,
      attrs: {
        steps: stats.steps,
        toolCalls: stats.toolCalls,
        totalInputTokens: stats.totalInputTokens,
        totalOutputTokens: stats.totalOutputTokens,
        ...(stats.cachedInputTokens > 0 ? { cacheReadTokens: stats.cachedInputTokens } : {}),
        ...(stats.cacheCreationTokens > 0 ? { cacheCreationTokens: stats.cacheCreationTokens } : {}),
        estimatedCost: stats.estimatedCost,
      },
    });
    // Note: steps are placed adjacently via offset accumulation. Inter-step overhead
    // (compaction, abort checks, todo injections) is NOT measured, so the sum of
    // child step spans will be less than the parent dr:{agentId} span. This is expected.
    let offset = 0;
    for (const st of stats.stepTimings) {
      tracer.addCompletedSpan(`dr:${agentId}:step_${st.step}`, loopStart + offset, st.durationMs, {
        kind: "llm",
        pid: PID.DR_AGENTS,
        tid,
        attrs: { tool: st.tool, inputTokens: st.inputTokens, outputTokens: st.outputTokens },
      });
      offset += st.durationMs;
    }
  }
}

/** How many times a prose step may ask for the rest of a reply the endpoint cut off. */
const MAX_PROSE_CONTINUATIONS = 6;

/**
 * A reply the endpoint ended at its output limit is finished rather than discarded: what it wrote
 * stays and the rest is asked for, one turn at a time. The history only grows (#50), so the kept
 * text comes back as a cached prefix instead of being generated again, and a section longer than
 * one reply — which no shorter rewrite can ever complete — finishes across as many turns as it needs.
 */
export async function finishTruncatedProse(
  first: LlmToolResponse,
  runProseStep: (prompt: string) => Promise<LlmToolResponse>,
  agentId: string,
  stepLabel: "prose" | "summary" = "prose",
): Promise<LlmToolResponse> {
  let reply = first;
  for (
    let round = 1;
    reply.stopReason === "length" && reply.text.trim().length > 0 && round <= MAX_PROSE_CONTINUATIONS;
    round++
  ) {
    const resume = resumePoint(reply.text);
    log.warn(
      { module: "AgentLoop" },
      `${agentId} (${stepLabel}): reply cut off at the output limit after ${(reply.usage?.outputTokens ?? 0).toLocaleString()} tokens; asking for the rest (${round}/${MAX_PROSE_CONTINUATIONS})`,
    );
    const next = await runProseStep(buildProseContinuationPrompt(resume.tail, resume.atLineStart));
    const text = joinContinuation(resume, next.text);
    // A continuation that adds nothing would loop: keep what was written and let validation judge it.
    if (text.length <= resume.kept.length) {
      log.warn(
        { module: "AgentLoop" },
        `${agentId} (${stepLabel}): continuation added nothing; keeping what was written`,
      );
      return { ...reply, text: resume.kept };
    }
    reply = { ...next, text };
  }
  return reply;
}
