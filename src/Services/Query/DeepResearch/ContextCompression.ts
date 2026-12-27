/**
 * Context compaction for agent message history.
 *
 * Strategy: append-only until context utilization exceeds threshold,
 * then full LLM compaction (summary + keep recent turns).
 *
 * Key design decisions:
 * - Turn-based slicing: messages are grouped into atomic "turns" (assistant + tool responses).
 *   Compaction never splits a turn, preventing orphan tool messages that cause API 400 errors.
 * - Post-compaction validation: validateMessageStructure() checks all three providers'
 *   hard constraints (OpenAI, Anthropic, Gemini) before committing. Failure → revert.
 * - Circuit breaker: consecutive compaction failures disable further attempts for the agent.
 *
 * Cache behavior:
 *   Append-only until threshold → 100% prefix cache hit → one compaction → stable new prefix.
 *   See: "Don't Break the Cache" (arXiv:2601.06007)
 */

import assert from "node:assert/strict";
import type { ChatMessage } from "@/Providers/LLM";
import type { LlmProvider } from "@/Types/Settings";
import { chatComplete, type TokenUsage } from "@/Providers/LLM";
import { getContextWindow } from "@/Lib/Models/ModelCapabilities";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";

// ── Turn: atomic unit of conversation ───────────────────────

interface Turn {
  startIdx: number;
  endIdx: number; // exclusive
  type: "assistant" | "tool_call" | "user";
}

/**
 * Parse messages into atomic turns. A turn is the smallest unit that can be
 * removed or kept without breaking message structure invariants.
 *
 * Turn types:
 *   - assistant: single assistant message without tool_calls
 *   - tool_call: assistant(toolCalls) + all corresponding tool response messages
 *   - user: single user message (including todo injections)
 *
 * messages[0] (system) is skipped — it's always preserved separately.
 */
export function parseTurns(messages: ChatMessage[]): Turn[] {
  const turns: Turn[] = [];
  let i = messages[0]?.role === "system" ? 1 : 0;

  while (i < messages.length) {
    const msg = messages[i];
    assert(msg != null, `Missing message at index ${i}`);

    if (msg.role === "user") {
      turns.push({ startIdx: i, endIdx: i + 1, type: "user" });
      i++;
    } else if (msg.role === "assistant") {
      const hasToolCalls = msg.toolCalls != null && msg.toolCalls.length > 0;
      if (!hasToolCalls) {
        turns.push({ startIdx: i, endIdx: i + 1, type: "assistant" });
        i++;
      } else {
        let j = i + 1;
        while (j < messages.length && messages[j]?.role === "tool") j++;
        turns.push({ startIdx: i, endIdx: j, type: "tool_call" });
        i = j;
      }
    } else if (msg.role === "tool") {
      // Orphan tool message — should not happen, but defensive: wrap as turn
      let j = i;
      while (j < messages.length && messages[j]?.role === "tool") j++;
      turns.push({ startIdx: i, endIdx: j, type: "tool_call" });
      i = j;
    } else {
      i++;
    }
  }
  return turns;
}

// ── Message structure validation ────────────────────────────

/**
 * Validate that a messages array satisfies all three LLM API providers' hard constraints.
 * Returns null if valid, or a human-readable error string describing the first violation.
 *
 * Rules enforced (violation = 400 from at least one provider):
 * 1. Every tool message must have a preceding assistant with matching toolCallId
 * 2. Every assistant+toolCalls must have all corresponding tool responses immediately after
 * 3. No consecutive assistant messages (Anthropic/Gemini reject)
 * 4. No consecutive user messages (Anthropic/Gemini reject)
 */
export function validateMessageStructure(
  messages: ChatMessage[],
  opts?: { checkConsecutiveUsersBeforeIdx?: number },
): string | null {
  const userCheckLimit = opts?.checkConsecutiveUsersBeforeIdx ?? messages.length;
  for (const [i, msg] of messages.entries()) {
    if (msg.role === "tool") {
      const toolCallId = msg.toolCallId;
      let found = false;
      for (let j = i - 1; j >= 0; j--) {
        const prev = messages[j];
        if (prev == null) return `Missing message at index ${j}`;
        if (prev.role === "assistant") {
          if (prev.toolCalls?.some((c) => c.id === toolCallId) === true) found = true;
          break;
        }
        if (prev.role !== "tool") break;
      }
      if (!found) {
        return `Orphan tool message at index ${i}: toolCallId="${toolCallId}" has no matching assistant+toolCalls`;
      }
    }

    if (msg.role === "assistant" && msg.toolCalls != null && msg.toolCalls.length > 0) {
      const expectedIds = new Set(msg.toolCalls.map((c) => c.id));
      let j = i + 1;
      while (j < messages.length) {
        const toolMsg = messages[j];
        if (toolMsg?.role !== "tool") break;
        expectedIds.delete(toolMsg.toolCallId);
        j++;
      }
      if (expectedIds.size > 0) {
        return `Assistant at index ${i} has unmatched toolCallIds: ${[...expectedIds].join(", ")}`;
      }
    }

    if (i > 0) {
      const prev = messages[i - 1];
      if (msg.role === "assistant" && prev?.role === "assistant") {
        return `Consecutive assistant messages at index ${i - 1} and ${i}`;
      }
      if (i < userCheckLimit && msg.role === "user" && prev?.role === "user") {
        return `Consecutive user messages at index ${i - 1} and ${i}`;
      }
    }
  }
  return null;
}

// ── Compaction prompt ───────────────────────────────────────

const COMPACTION_PROMPT = `Compress this autonomous research agent's tool-call history into a structured summary. The agent has no human interaction, and all context comes from tool calls and their results. Optimize for the agent's ability to continue its research task without re-executing completed work.

Before summarizing, analyze:
1. What is the research sub-question or goal?
2. What searches were run and what did they find?
3. Which papers were ingested into the library?
4. Which tool calls failed and why? (critical, prevents retrying identical failed calls)
5. What evidence sources and exact citation tags were collected (paper chunks, clinical-trial snapshots, selected FDA labels, or FAERS query snapshots)?
6. What is the todo plan status (which items are done and which are pending)?

## Research Progress
- Sub-question or goal being investigated
- Searches executed: "search_online('query') → N candidates, selected [cand-1, cand-5, ...]"
- Papers ingested: list each as "paperId: short title (journal, year)"
- Evidence found: preserve the exact displayed citation tag and source, e.g. "[E3] paper chunk: one-line topic", "[nct-NCT01234567] trial snapshot: one-line finding", "[fda-label-<setId>] FDA label: regulatory claim", or "[fda-faers-<hash>] FAERS signal: query scope + top signal"

## Failed Calls (DO NOT RETRY these)
- Tool calls that errored, with the exact error reason
- Candidate papers that failed to ingest (DOI, reason)
- Queries that returned zero useful results

## Todo Status
- List each todo item with ID and status (done/pending/skipped)
- For completed items: include the structured output (paperIds, keyFindings, confidence)

## IDs Registry (EXACT strings, use directly in tool calls)
- candidateIds: [cand-1, cand-5, ...]
- paperIds: [paper-xxx, ...]
- citation tags / canonical IDs: [E1, E3, ctx-xxxxxxxx, nct-NCT01234567, fda-label-..., fda-faers-..., ...]

## Compression Rules
- If a previous compaction summary appears at the start of the history, merge and carry forward its still-relevant IDs, failed calls, and todo status
- Recent tool calls matter more than early ones
- Omit raw candidate lists (just: query → count → selected IDs)
- Omit full evidence text (just: exact citation tag + source type + topic/finding)
- Omit full paper text from read_paper (just: paperId + key finding)
- If cutting, priority: failed calls > todo status > IDs > evidence > search history`;

// ── Main compaction function ────────────────────────────────

export const COMPACTION_SUMMARY_PREFIX = "[Context compacted: earlier tool calls summarized]";
const COMPACTION_CONTINUE_PREFIX = "SYSTEM: Earlier tool-call history has been compacted into the summary above.";

export type CompactionResult =
  | { status: "not_needed" }
  | { status: "skipped"; reason: "no_summarizer" | "circuit_breaker" | "too_few_turns" }
  | { status: "compacted"; turnsCompacted: number; summaryChars: number }
  | { status: "failed"; reason: string };

export interface CompactOptions {
  utilization?: number | null;
  summarizer?: LlmProvider;
  tracer?: Tracer;
  signal?: AbortSignal;
  /** Circuit breaker: number of consecutive failures so far. Caller increments on failure, resets on success. */
  compactionFailures?: number;
  /** Invoked after compaction commits the rewritten history so callers can reset context-dependent caches. */
  onCompacted?: () => void;
}

const KEEP_RECENT_TURNS = 3;
const COMPACTION_THRESHOLD = 0.75;
const MIN_TURNS_TO_COMPACT = 4;
const MAX_COMPACTION_FAILURES = 3;

function isCompactionSummaryMessage(msg: ChatMessage | undefined): boolean {
  return msg?.role === "assistant" && msg.content.startsWith(COMPACTION_SUMMARY_PREFIX);
}

function isCompactionSummaryTurn(turn: Turn | undefined, messages: ChatMessage[]): boolean {
  return turn?.type === "assistant" && isCompactionSummaryMessage(messages[turn.startIdx]);
}

/**
 * Turn-based full compaction: append-only until context is too large,
 * then replace old turns with LLM summary + keep recent turns intact.
 *
 * Returns a typed CompactionResult distinguishing "not_needed", "skipped" (standing preconditions
 * not met — must not trip the circuit breaker), "compacted", and "failed" (real compaction error).
 * On validation or summarizer failure, restores original messages before returning "failed".
 */
export async function compactMessages(messages: ChatMessage[], opts: CompactOptions = {}): Promise<CompactionResult> {
  const utilization = opts.utilization ?? null;

  if (utilization == null || utilization < COMPACTION_THRESHOLD) return { status: "not_needed" };
  if (opts.summarizer == null) {
    return { status: "skipped", reason: "no_summarizer" };
  }
  if ((opts.compactionFailures ?? 0) >= MAX_COMPACTION_FAILURES) {
    return { status: "skipped", reason: "circuit_breaker" };
  }

  // Parse into turns (skip system message at index 0)
  const turns = parseTurns(messages);
  if (turns.length < KEEP_RECENT_TURNS + MIN_TURNS_TO_COMPACT) {
    return { status: "skipped", reason: "too_few_turns" };
  }

  const recentTurns = turns.slice(-KEEP_RECENT_TURNS);
  const oldTurns = turns.slice(0, turns.length - KEEP_RECENT_TURNS);
  // oldTurns[0] is the initial user prompt turn — skip it from summarization (it's preserved separately)
  const initialUserTurn = oldTurns[0]?.type === "user" ? (oldTurns.shift() ?? null) : null;

  if (oldTurns.length < 2) return { status: "skipped", reason: "too_few_turns" };

  // Exclude prior compaction scaffolding (summaryAssistant + synthetic continueText) when checking
  // whether enough new turns have accumulated to warrant another compaction.
  const hasPriorSummary = isCompactionSummaryTurn(oldTurns[0], messages);
  const scaffoldingTurns =
    hasPriorSummary &&
    oldTurns[1]?.type === "user" &&
    messages[oldTurns[1].startIdx]?.content.startsWith(COMPACTION_CONTINUE_PREFIX) === true
      ? 2
      : hasPriorSummary
        ? 1
        : 0;
  if (oldTurns.length - scaffoldingTurns < 2) return { status: "skipped", reason: "too_few_turns" };

  opts.tracer?.event("dr_compaction_triggered", {
    pid: PID.DR_AGENTS,
    attrs: {
      utilization,
      threshold: COMPACTION_THRESHOLD,
      turnsToCompact: oldTurns.length,
      recentTurns: KEEP_RECENT_TURNS,
    },
  });
  log.info(
    { module: "Compaction" },
    `Context at ${(utilization * 100).toFixed(0)}% — compacting ${oldTurns.length} turns, keeping ${KEEP_RECENT_TURNS} recent`,
  );

  // Snapshot for rollback on validation failure
  const snapshot = messages.map((m) => ({ ...m }));

  // Serialize old turns for summarizer input
  let historyText = serializeTurns(oldTurns, messages);

  // Protect against summarizer context window overflow while preserving any prior compaction summary
  const summarizerCtx = await getContextWindow(opts.summarizer.model, opts.summarizer.baseModel);
  if (summarizerCtx != null) {
    const maxInputTokens = Math.floor(summarizerCtx * 0.8);
    const minRemaining = hasPriorSummary ? 2 : 1;
    let droppedTurns = 0;
    while (oldTurns.length > minRemaining && historyText.length / 4 > maxInputTokens) {
      if (hasPriorSummary) {
        oldTurns.splice(1, 1);
      } else {
        oldTurns.shift();
      }
      droppedTurns++;
      historyText = serializeTurns(oldTurns, messages);
    }
    if (droppedTurns > 0) {
      log.warn(
        { module: "Compaction" },
        `Summarizer input exceeded window budget; dropped ${droppedTurns} oldest non-summary turn(s)`,
      );
    }
  } else {
    log.warn({ module: "Compaction" }, "Cannot determine summarizer context window — skipping input truncation");
  }

  const compactSpan = opts.tracer?.startSpan("compaction", {
    kind: "llm",
    pid: PID.DR_AGENTS,
    attrs: { turnsCompacted: oldTurns.length, model: opts.summarizer.model },
  });
  try {
    let compactUsage: TokenUsage | undefined;
    let finishReason = "";
    const summary = await chatComplete(
      COMPACTION_PROMPT,
      historyText,
      opts.summarizer,
      opts.signal,
      (u) => {
        compactUsage = u;
      },
      (reason) => {
        finishReason = reason;
      },
    );
    if (finishReason === "length") {
      compactSpan?.setStatus("degraded");
      compactSpan?.end();
      log.warn({ module: "Compaction" }, "Summary truncated at output token limit — keeping original history");
      return { status: "failed", reason: "summary_truncated" };
    }
    if (summary.trim().length === 0 || summary.length > historyText.length) {
      compactSpan?.setStatus("degraded");
      compactSpan?.end();
      log.warn({ module: "Compaction" }, "Summary empty or longer than input — skipping");
      return { status: "failed", reason: "summary_empty_or_longer" };
    }

    compactSpan?.setAttr("summaryChars", summary.length);
    if (compactUsage != null) {
      compactSpan?.setAttr("input_tokens", compactUsage.inputTokens);
      compactSpan?.setAttr("output_tokens", compactUsage.outputTokens);
      if (compactUsage.cachedInputTokens != null && compactUsage.cachedInputTokens > 0) {
        compactSpan?.setAttr("cache_read_tokens", compactUsage.cachedInputTokens);
      }
    }
    compactSpan?.end();

    // Extract recent messages from turns
    const firstRecentTurn = recentTurns[0];
    assert(firstRecentTurn != null, "Compaction must retain a recent turn");
    const keepFromIdx = firstRecentTurn.startIdx;
    const recentMessages = messages.slice(keepFromIdx);

    // Assemble new messages array
    const system = messages[0]; // system prompt
    assert(system != null, "Compaction must retain the system prompt");
    const userInitial =
      initialUserTurn != null ? messages.slice(initialUserTurn.startIdx, initialUserTurn.endIdx) : messages.slice(1, 2);
    const summaryAssistant: ChatMessage = {
      role: "assistant",
      content: `${COMPACTION_SUMMARY_PREFIX}\n\n${summary}`,
    };
    const continueText =
      `${COMPACTION_CONTINUE_PREFIX} ` +
      "All IDs and citation tags (paperId, candidateId, objectId, NCT ID, [E#]) are exact; preserve and use them directly. " +
      "Do NOT re-execute searches or ingestions listed as completed. Check your todo plan and continue.";

    messages.length = 0;
    messages.push(system, ...userInitial, summaryAssistant);

    // Handle role alternation: if recent starts with user, merge continueText into it
    if (recentMessages[0]?.role === "user") {
      recentMessages[0] = { role: "user", content: continueText + "\n\n" + recentMessages[0].content };
      messages.push(...recentMessages);
    } else {
      messages.push({ role: "user", content: continueText }, ...recentMessages);
    }

    // Validate structure before committing. Consecutive user messages are checked up through the
    // compaction seam so pre-existing multi-note user injections in recentMessages do not trigger
    // false rollbacks.
    const seamEndIdx = messages.length - recentMessages.length + 1;
    const error = validateMessageStructure(messages, { checkConsecutiveUsersBeforeIdx: seamEndIdx });
    if (error != null) {
      messages.length = 0;
      messages.push(...snapshot);
      log.warn({ module: "Compaction" }, `Validation failed: ${error} — reverted`);
      return { status: "failed", reason: `validation_failed: ${error}` };
    }

    log.info(
      { module: "Compaction" },
      `Done: ${oldTurns.length} turns → ${summary.length} chars summary, ${messages.length} messages total`,
    );
    opts.onCompacted?.();
    return { status: "compacted", turnsCompacted: oldTurns.length, summaryChars: summary.length };
  } catch (err) {
    compactSpan?.setStatus("error");
    compactSpan?.end();
    // Restore original messages
    messages.length = 0;
    messages.push(...snapshot);
    if (opts.signal?.aborted === true) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    log.warn({ module: "Compaction" }, `Failed, keeping original: ${reason}`);
    return { status: "failed", reason };
  }
}

/**
 * Stateful compaction controller for a single agent loop.
 *
 * Tracks the most recent LLM call's context utilization (never the monotonic peak) and the
 * consecutive-failure circuit breaker. Clearing `lastUtilization` on successful compaction
 * ensures compaction cannot re-trigger until a subsequent LLM call measures the post-compaction
 * context size.
 */
export class ContextCompactor {
  private lastUtilization: number | null = null;
  private consecutiveFailures = 0;
  private warnedNoSummarizer = false;
  private warnedBreakerOpen = false;
  private readonly contextWindow: number | null;
  private readonly summarizer: LlmProvider | undefined;
  private readonly tracer: Tracer | undefined;
  private readonly onCompacted: (() => void) | undefined;

  constructor(opts: {
    contextWindow: number | null;
    summarizer?: LlmProvider;
    tracer?: Tracer;
    onCompacted?: () => void;
  }) {
    this.contextWindow = opts.contextWindow;
    this.summarizer = opts.summarizer;
    this.tracer = opts.tracer;
    this.onCompacted = opts.onCompacted;
  }

  /** Record input tokens from the latest LLM call to update current context utilization. */
  observeUsage(inputTokens: number | undefined): void {
    if (this.contextWindow != null && inputTokens != null && inputTokens > 0) {
      this.lastUtilization = inputTokens / this.contextWindow;
    }
  }

  /** Attempt compaction when current context utilization reaches the threshold. */
  async compactIfNeeded(messages: ChatMessage[], signal?: AbortSignal): Promise<CompactionResult> {
    if (this.lastUtilization == null || this.lastUtilization < COMPACTION_THRESHOLD) {
      return { status: "not_needed" };
    }
    if (this.summarizer == null) {
      if (!this.warnedNoSummarizer) {
        this.warnedNoSummarizer = true;
        log.warn(
          { module: "Compaction" },
          `Context at ${(this.lastUtilization * 100).toFixed(0)}% but no summarizer configured — skipping`,
        );
      }
      return { status: "skipped", reason: "no_summarizer" };
    }
    if (this.consecutiveFailures >= MAX_COMPACTION_FAILURES) {
      if (!this.warnedBreakerOpen) {
        this.warnedBreakerOpen = true;
        log.warn({ module: "Compaction" }, "Circuit breaker open — skipping further compaction attempts");
      }
      return { status: "skipped", reason: "circuit_breaker" };
    }

    const result = await compactMessages(messages, {
      utilization: this.lastUtilization,
      summarizer: this.summarizer,
      tracer: this.tracer,
      signal,
      compactionFailures: this.consecutiveFailures,
      onCompacted: this.onCompacted,
    });
    if (result.status === "compacted") {
      this.consecutiveFailures = 0;
      this.lastUtilization = null;
    } else if (result.status === "failed") {
      this.consecutiveFailures++;
    }
    return result;
  }
}

// ── Helpers ─────────────────────────────────────────────────

function serializeTurns(turns: Turn[], messages: ChatMessage[]): string {
  const parts: string[] = [];
  for (const turn of turns) {
    for (const m of messages.slice(turn.startIdx, turn.endIdx)) {
      if (isCompactionSummaryMessage(m)) {
        // Preserve prior compaction summaries in full so IDs Registry, Todo Status, and Failed
        // Calls are not truncated on subsequent compactions.
        parts.push(`PREVIOUS COMPACTION SUMMARY:\n${m.content}`);
      } else if (m.role === "assistant") {
        const toolHint =
          m.toolCalls != null && m.toolCalls.length > 0
            ? ` [calls: ${m.toolCalls.map((tc) => tc.name).join(", ")}]`
            : "";
        parts.push(`ASSISTANT${toolHint}: ${m.content.slice(0, 500)}`);
      } else if (m.role === "tool") {
        parts.push(`TOOL(${m.name}): ${m.content.slice(0, 800)}`);
      } else if (m.role === "user") {
        parts.push(`USER: ${m.content.slice(0, 300)}`);
      }
    }
  }
  return parts.join("\n\n");
}
