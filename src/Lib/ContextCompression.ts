/**
 * Tool-aware context compression for agent message history.
 *
 * Keeps recent N tool results intact; compresses older ones with
 * per-tool structured strategies (JSON field extraction, not raw truncation).
 *
 * Async interface to support future LLM-based summarization (e.g. read_paper).
 */

import type { ChatMessage } from "@/Providers/LLMTools";

/** Number of recent tool results to keep in full */
const KEEP_RECENT_RESULTS = 3;

export type Compressor = (content: string) => string | Promise<string>;

function identity(s: string): string {
  return s;
}

// ── Per-tool compressor registry ────────────────────────────

/** Per-tool structured compression for old tool results (best-effort, try/catch guarded) */
export const TOOL_COMPRESSOR: Record<string, Compressor> = {
  // ── Keep as-is (small or critical) ──
  read_paper: (content: string): string => {
    if (content.length <= 300) return content;
    const preview = content.slice(0, 200);
    const lineCount = (content.match(/\n/g) ?? []).length;
    return `${preview}...\n[${content.length} chars, ${lineCount} lines — full content consumed by agent]`;
  },
  get_paper_details: identity,
  get_corpus_overview: identity,
  report_status: identity,
  report_evaluation: identity,
  ask_user: identity,

  // ── Structured compression: extract key fields ──
  search_online: compressCandidateList,
  get_references: compressCandidateList,
  find_similar: compressCandidateList,
  search_library: compressEvidenceList,
  batch_execute: compressBatchResult,

  // ── Aggressive: already a short string, but cap just in case ──
  ingest_papers: (s) => s.slice(0, 300),
  add_to_library: identity,
  remove_paper: identity,
};

// ── Compressor implementations ──────────────────────────────
// Note: JSON.parse without Zod is intentional here — these compress the system's
// own tool output (shape is controlled), and the try/catch fallback handles any
// unexpected format by truncating to raw string.

/** search_online / get_references / find_similar → keep top 10 candidateId + title */
function compressCandidateList(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return content.slice(0, 300);
    const summary = arr.slice(0, 10).map((c) => ({
      candidateId: c.candidateId,
      title: c.title,
      year: c.year,
      quartile: c.quartile,
      citationCount: c.citationCount,
    }));
    return JSON.stringify(summary) + (arr.length > 10 ? `\n... ${arr.length - 10} more candidates omitted` : "");
  } catch {
    return content.slice(0, 300);
  }
}

/** search_library → keep objectId + paperId + score + content first sentence */
function compressEvidenceList(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return content.slice(0, 600);
    const summary = arr.map((c) => ({
      objectId: c.objectId,
      paperId: c.paperId,
      score: c.score,
      paperTitle: c.paperTitle,
      snippet: typeof c.content === "string" ? c.content.slice(0, 80) : "",
    }));
    return JSON.stringify(summary);
  } catch {
    return content.slice(0, 600);
  }
}

/** batch_execute → compress each sub-result with its tool's strategy */
function compressBatchResult(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<{ tool?: string; result?: string; error?: string }>;
    if (!Array.isArray(arr)) return content.slice(0, 600);
    const summary = arr.map((item) => {
      if (item.error != null) return { tool: item.tool, error: item.error };
      const compressor = TOOL_COMPRESSOR[item.tool ?? ""] ?? ((s: string) => s.slice(0, 200));
      return { tool: item.tool, result: compressor(item.result ?? "") };
    });
    return JSON.stringify(summary);
  } catch {
    return content.slice(0, 600);
  }
}

// ── Main compression function ───────────────────────────────

/**
 * Compress old tool results in message history to reduce token consumption.
 * Keeps recent N tool results intact; compresses older ones with structured per-tool strategies.
 */
export async function compactMessages(messages: ChatMessage[]): Promise<ChatMessage[]> {
  const toolIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]!.role === "tool") toolIndices.push(i);
  }

  if (toolIndices.length <= KEEP_RECENT_RESULTS) return messages;

  const cutoffIdx = toolIndices[toolIndices.length - KEEP_RECENT_RESULTS]!;
  const result: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role !== "tool" || i >= cutoffIdx) {
      result.push(msg);
      continue;
    }

    const compressor = TOOL_COMPRESSOR[msg.name ?? ""];
    if (compressor == null || compressor === identity) {
      result.push(msg);
      continue;
    }

    const compressed = await compressor(msg.content);
    result.push(compressed.length < msg.content.length ? { ...msg, content: compressed } : msg);
  }
  return result;
}
