/**
 * Context compaction for agent message history.
 *
 * Strategy: append-only until context utilization exceeds threshold,
 * then full LLM compaction (summary + keep recent messages).
 *
 * Why not sliding window compression:
 *   Sliding compression modifies one old message per step → breaks prefix cache every step → 25% hit rate.
 *   Full compaction: 0 modifications until threshold → 100% cache hit → one compaction → stable new prefix.
 *   See: "Don't Break the Cache" (arXiv:2601.06007) — system-prompt-only caching is optimal for agents.
 */

import type { ChatMessage } from "@/Providers/LLM";
import type { LlmProvider } from "@/Types/Settings";
import { chatComplete, type TokenUsage } from "@/Providers/LLM";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { PID } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";

// ── Compaction prompt ─────────────────────────────────────

const COMPACTION_PROMPT = `Compress this autonomous research agent's tool-call history into a structured summary. The agent has no human interaction — all context comes from tool calls and their results. Optimize for the agent's ability to continue its research task without re-executing completed work.

Before summarizing, analyze:
1. What is the research sub-question or goal?
2. What searches were run and what did they find?
3. Which papers were ingested into the library?
4. Which tool calls failed and why? (critical — prevents retrying identical failed calls)
5. What evidence chunks (objectIds) were collected?
6. What is the todo plan status — which items done, which pending?

## Research Progress
- Sub-question or goal being investigated
- Searches executed: "search_online('query') → N candidates, selected [cand-1, cand-5, ...]"
- Papers ingested: list each as "paperId: short title (journal, year)"
- Evidence found: list each as "objectId (ctx-XXX): one-line topic"

## Failed Calls (DO NOT RETRY these)
- Tool calls that errored, with the exact error reason
- Candidate papers that failed to ingest (DOI, reason)
- Queries that returned zero useful results

## Todo Status
- List each todo item with ID and status (done/pending/skipped)
- For completed items: include the structured output (paperIds, keyFindings, confidence)

## IDs Registry (EXACT strings — use directly in tool calls)
- candidateIds: [cand-1, cand-5, ...]
- paperIds: [paper-xxx, ...]
- objectIds: [ctx-xxxxxxxx, ...]

## Compression Rules
- Recent tool calls matter more than early ones
- Omit raw candidate lists (just: query → count → selected IDs)
- Omit full evidence text (just: objectId + topic)
- Omit full paper text from read_paper (just: paperId + key finding)
- If cutting, priority: failed calls > todo status > IDs > evidence > search history`;

// ── Main compaction function ──────────────────────────────

export interface CompactOptions {
  /** Context utilization ratio (0-1) from last LLM response */
  utilization?: number | null;
  /** LLM config for generating compaction summary */
  summarizer?: LlmProvider;
  tracer?: Tracer;
}

/** How many recent messages to keep intact after compaction (≈3 complete tool rounds) */
const KEEP_RECENT_MESSAGES = 6;
/** Context utilization threshold to trigger compaction */
const COMPACTION_THRESHOLD = 0.75;
/** Minimum messages to make compaction worthwhile */
const MIN_MESSAGES_TO_COMPACT = 8;

/**
 * Threshold-based full compaction: append-only until context is too large,
 * then replace old messages with LLM summary + keep recent messages.
 *
 * Cache behavior:
 * - Before compaction: messages grow append-only → prefix 100% stable → full cache hits
 * - At compaction: old messages replaced with summary → prefix breaks once
 * - After compaction: new prefix (system + user + summary) stable → cache rebuilds
 *
 * Mutates `messages` in-place.
 */
export async function compactMessages(messages: ChatMessage[], opts: CompactOptions = {}): Promise<void> {
  const utilization = opts.utilization ?? null;

  // Don't compact if we're under the threshold or missing a summarizer
  if (utilization == null || utilization < COMPACTION_THRESHOLD) return;
  if (opts.summarizer == null) {
    log.warn(
      { module: "Compaction" },
      `Context at ${(utilization * 100).toFixed(0)}% but no summarizer configured — skipping`,
    );
    return;
  }
  // Need enough messages to make compaction worthwhile
  // messages[0] = system, messages[1] = user, then tool rounds
  if (messages.length < KEEP_RECENT_MESSAGES + MIN_MESSAGES_TO_COMPACT) return;

  const keepFrom = messages.length - KEEP_RECENT_MESSAGES;
  const toSummarize = messages.slice(2, keepFrom); // skip system + initial user
  if (toSummarize.length < 4) return;

  opts.tracer?.event("dr_compaction_triggered", {
    pid: PID.DR_AGENTS,
    attrs: { utilization, threshold: COMPACTION_THRESHOLD, messagesToCompact: toSummarize.length },
  });
  log.info(
    { module: "Compaction" },
    `Context at ${(utilization * 100).toFixed(0)}% — compacting ${toSummarize.length} messages, keeping ${KEEP_RECENT_MESSAGES} recent`,
  );

  // Format old messages for the summarizer
  const historyText = toSummarize
    .map((m) => {
      if (m.role === "assistant") {
        const toolHint =
          m.toolCalls != null && m.toolCalls.length > 0
            ? ` [calls: ${m.toolCalls.map((tc) => tc.name).join(", ")}]`
            : "";
        return `ASSISTANT${toolHint}: ${m.content.slice(0, 500)}`;
      }
      if (m.role === "tool") return `TOOL(${m.name}): ${m.content.slice(0, 800)}`;
      if (m.role === "user") return `USER: ${m.content.slice(0, 300)}`;
      return `${m.role}: ${m.content.slice(0, 200)}`;
    })
    .join("\n\n");

  const compactSpan = opts.tracer?.startSpan("compaction", {
    kind: "llm",
    pid: PID.DR_AGENTS,
    attrs: { beforeMessages: toSummarize.length, model: opts.summarizer.model },
  });
  try {
    let compactUsage: TokenUsage | undefined;
    const summary = await chatComplete(COMPACTION_PROMPT, historyText, opts.summarizer, undefined, (u) => {
      compactUsage = u;
    });
    if (summary.length === 0 || summary.length > historyText.length) {
      compactSpan?.setStatus("degraded");
      compactSpan?.end();
      log.warn({ module: "Compaction" }, "Summary empty or longer than input — skipping");
      return;
    }

    compactSpan?.setAttr("summaryChars", summary.length);
    if (compactUsage != null) {
      compactSpan?.setAttr("input_tokens", compactUsage.inputTokens);
      compactSpan?.setAttr("output_tokens", compactUsage.outputTokens);
    }
    compactSpan?.end();

    // Replace: keep [system, user] + insert summary + keep recent messages
    const recentMessages = messages.slice(keepFrom);
    messages.length = 2; // keep system + initial user
    messages.push(
      {
        role: "assistant",
        content: `[Context compacted — earlier tool calls summarized]\n\n${summary}`,
      },
      {
        role: "user",
        content:
          "SYSTEM: Earlier tool-call history has been compacted into the summary above. " +
          "All IDs (paperId, candidateId, objectId) are exact — use them directly in tool calls. " +
          "Do NOT re-execute searches or ingestions listed as completed. Check your todo plan and continue.",
      },
      ...recentMessages,
    );

    log.info(
      { module: "Compaction" },
      `Done: ${toSummarize.length} messages → ${summary.length} chars summary, ${messages.length} messages total`,
    );
  } catch (err) {
    compactSpan?.setStatus("error");
    compactSpan?.end();
    // Compaction failure is non-critical — agent continues with full context
    log.warn({ module: "Compaction" }, `Failed, keeping original: ${err instanceof Error ? err.message : err}`);
  }
}
