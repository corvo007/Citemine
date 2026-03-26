/**
 * Dynamic context compression for agent message history.
 *
 * Compression intensity scales with context window utilization:
 *   < 40%  → relaxed (keep 5 recent results)
 *   40-70% → normal  (keep 3 recent results, structured compression)
 *   > 70%  → aggressive (keep 1 recent result, LLM summarization for read_paper)
 */

import type { ChatMessage } from "@/Providers/LLMTools";
import type { LlmProvider } from "@/Types/Settings";
import { chatComplete } from "@/Providers/LLM";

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

/** Build aggressive compressor set, optionally with LLM summarizer for read_paper */
function buildAggressiveCompressors(summarizer?: LlmProvider): Record<string, Compressor> {
  return {
    ...TOOL_COMPRESSOR,
    read_paper: summarizer != null ? makeLlmSummarizer(summarizer) : TOOL_COMPRESSOR["read_paper"]!,
    get_paper_details: (s) => s.slice(0, 200),
    get_corpus_overview: (s) => s.slice(0, 200),
    search_library: compressEvidenceAggressive,
    search_online: compressCandidateAggressive,
    get_references: compressCandidateAggressive,
    find_similar: compressCandidateAggressive,
  };
}

// ── LLM summarizer for read_paper ───────────────────────────

const SUMMARIZE_PROMPT = `You are a research content compressor. Summarize the following paper excerpt in 150-200 words, preserving:
- Key findings, methods, and quantitative data (effect sizes, p-values, confidence intervals)
- Author claims and conclusions
- Any limitations mentioned

Do NOT add commentary. Output ONLY the summary.`;

/** Create a compressor that uses an LLM to summarize read_paper content */
function makeLlmSummarizer(config: LlmProvider): Compressor {
  return async (content: string): Promise<string> => {
    // Skip if already short
    if (content.length <= 500) return content;
    try {
      const summary = await chatComplete(SUMMARIZE_PROMPT, content.slice(0, 4000), config);
      // Verify the summary is actually shorter
      if (summary.length > 0 && summary.length < content.length) {
        return `[LLM summary] ${summary}`;
      }
    } catch (err) {
      console.warn(
        `[Compression] LLM summarization failed, falling back to truncation: ${err instanceof Error ? err.message : err}`,
      );
    }
    // Fallback to truncation
    const preview = content.slice(0, 200);
    return `${preview}...\n[${content.length} chars — summarization failed, truncated]`;
  };
}

// ── Main compression function ───────────────────────────────

export interface CompactOptions {
  /** Context utilization ratio (0-1), drives compression intensity */
  utilization?: number | null;
  /** LLM config for summarization (used in aggressive mode for read_paper) */
  summarizer?: LlmProvider;
}

/**
 * Compress old tool results **in-place** to preserve prefix cache hits.
 *
 * LLM providers (OpenAI/Anthropic/Gemini) cache request prefixes automatically.
 * By mutating `messages` directly, once a tool result is compressed it stays
 * compressed — prefix is stable across steps → cache hits for all prior turns.
 *
 * Intensity scales with context utilization (null = use normal level).
 * At aggressive level (>70%), read_paper results are LLM-summarized if summarizer is provided.
 */
export async function compactMessages(messages: ChatMessage[], opts: CompactOptions = {}): Promise<void> {
  const intensity = getIntensity(opts.utilization ?? null);
  const keepRecent = KEEP_RECENT[intensity];
  const compressors = intensity === "aggressive" ? buildAggressiveCompressors(opts.summarizer) : TOOL_COMPRESSOR;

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
