/**
 * Dynamic context compression for agent message history.
 *
 * Compression intensity scales with context window utilization:
 *   < 40%  → relaxed (keep 5 recent results)
 *   40-70% → normal  (keep 3 recent results, structured compression)
 *   > 70%  → aggressive (keep 1 recent result, compress everything including read_paper)
 *
 * Async interface to support future LLM-based summarization.
 */

import type { ChatMessage } from "@/Providers/LLMTools";

/** Compression intensity levels driven by context utilization */
type Intensity = "relaxed" | "normal" | "aggressive";

function getIntensity(utilization: number | null): Intensity {
  if (utilization == null) return "normal";
  if (utilization < 0.4) return "relaxed";
  if (utilization < 0.7) return "normal";
  return "aggressive";
}

const KEEP_RECENT: Record<Intensity, number> = { relaxed: 5, normal: 3, aggressive: 1 };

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

// ── Aggressive compressors (used at > 70% utilization) ──────

/** At aggressive level, even search_library gets stripped to bare IDs */
function compressEvidenceAggressive(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return content.slice(0, 200);
    const summary = arr.map((c) => ({ objectId: c.objectId, paperId: c.paperId, score: c.score }));
    return JSON.stringify(summary);
  } catch {
    return content.slice(0, 200);
  }
}

/** At aggressive level, candidate lists get even shorter */
function compressCandidateAggressive(content: string): string {
  try {
    const arr = JSON.parse(content) as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return content.slice(0, 150);
    const summary = arr.slice(0, 5).map((c) => ({ candidateId: c.candidateId, title: c.title }));
    return JSON.stringify(summary) + (arr.length > 5 ? `\n... ${arr.length - 5} more omitted` : "");
  } catch {
    return content.slice(0, 150);
  }
}

/** Aggressive overrides: compress tools that are normally kept as-is */
const AGGRESSIVE_COMPRESSOR: Record<string, Compressor> = {
  ...TOOL_COMPRESSOR,
  get_paper_details: (s) => s.slice(0, 200),
  get_corpus_overview: (s) => s.slice(0, 200),
  search_library: compressEvidenceAggressive,
  search_online: compressCandidateAggressive,
  get_references: compressCandidateAggressive,
  find_similar: compressCandidateAggressive,
};

// ── Main compression function ───────────────────────────────

/**
 * Compress old tool results **in-place** to preserve prefix cache hits.
 *
 * LLM providers (OpenAI/Anthropic/Gemini) cache request prefixes automatically.
 * If we re-create the array each step, sliding the compression window forward
 * changes previously-sent messages → prefix diverges → cache miss every step.
 *
 * By mutating `messages` directly, once a tool result is compressed it stays
 * compressed. The prefix is stable across steps → cache hits for all prior turns.
 *
 * Intensity scales with context utilization (null = use normal level).
 */
export async function compactMessages(messages: ChatMessage[], utilization?: number | null): Promise<void> {
  const intensity = getIntensity(utilization ?? null);
  const keepRecent = KEEP_RECENT[intensity];
  const compressors = intensity === "aggressive" ? AGGRESSIVE_COMPRESSOR : TOOL_COMPRESSOR;

  const toolIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]!.role === "tool") toolIndices.push(i);
  }

  if (toolIndices.length <= keepRecent) return;

  const cutoffIdx = toolIndices[toolIndices.length - keepRecent]!;
  for (let i = 0; i < cutoffIdx; i++) {
    const msg = messages[i]!;
    if (msg.role !== "tool") continue;

    const compressor = compressors[msg.name ?? ""];
    if (compressor == null || compressor === identity) continue;

    const compressed = await compressor(msg.content);
    if (compressed.length < msg.content.length) {
      messages[i] = { ...msg, content: compressed };
    }
  }
}
