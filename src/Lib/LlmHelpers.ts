/**
 * Pure utility functions for LLM tool-calling agents.
 * No I/O, no state.
 */

import type { RetrieveResult } from "@/Types/Library";
import type { ShortTagRegistry } from "@/Services/Query/CitationRepair";

export function formatChunkLabel(pageNumber: number | null): string {
  return pageNumber != null ? `chunk ${pageNumber}` : "";
}

// ── Evidence Block Formatting ──────────────────────────────

/**
 * Format RetrieveResult[] as semantic evidence blocks for LLM consumption.
 *
 * LiRA (arXiv:2510.05138) showed that semantic citation anchors like
 * "[Author Year; Journal]" dramatically improve citation accuracy
 * (F1 0.76 vs 0.14 for opaque IDs).
 *
 * We use "[E1]...[EN]" with rich metadata so the LLM can cite meaningfully,
 * while preserving ctx-ID for downstream reference mapping.
 */
export function formatEvidenceBlocks(results: RetrieveResult[], shortTags?: ShortTagRegistry): string {
  if (results.length === 0) return "No evidence found for this query.";

  const blocks = results.map((r, i) => {
    // With a section registry: cite by short, section-stable [E#] (copy-reliable). Otherwise: [E{index}].
    const label = shortTags != null ? `[${shortTags.tagFor(r.objectId)}]` : `[E${i + 1}]`;
    const journalName = r.journal.trim().length > 0 ? r.journal : "journal n/a";
    const journal = r.quartile != null ? `${journalName} (${r.quartile})` : journalName;
    const ifStr = r.impactFactor != null ? `, IF=${r.impactFactor.toFixed(1)}` : "";
    const authorStr = r.authors.length > 0 ? `${r.authors[0]}${r.authors.length > 1 ? " et al." : ""}` : "";
    const header =
      authorStr.length > 0
        ? `${label} ${authorStr} (${r.year}). "${r.paperTitle}". ${journal}${ifStr}`
        : `${label} ${r.paperTitle} (${r.year}), ${journal}${ifStr}`;
    const chunk = r.pageNumber != null ? `, ${formatChunkLabel(r.pageNumber)}` : "";
    // Chunk quality flags: type (table/figure/abstract), DOI, full-text status
    const typeTag = r.chunkType !== "text" ? ` [${r.chunkType}]` : "";
    const doiStr = r.doi != null ? ` | DOI:${r.doi}` : "";
    const pmidStr = r.pmid != null ? ` | PMID:${r.pmid}` : "";
    const ftTag = r.fullTextAvailable ? "" : " | abstract-only";
    // When short tags are in use, hide the long objectId so the model cites the copy-reliable [E#].
    const idPart = shortTags != null ? "" : ` | objectId: ${r.objectId}`;
    const sourceUnit = r.sourceUnit != null ? ` | sourceUnit:${r.sourceUnit}` : "";
    const studyUnit =
      r.linkedNctIds != null && r.linkedNctIds.length > 0
        ? ` | studyUnit:${r.linkedNctIds.join(",")} (trial-linked result/protocol publication and registry are one study, not independent evidence)`
        : "";
    const source = `paperId: ${r.paperId}${idPart}${chunk}${typeTag}${doiStr}${pmidStr}${ftTag}${sourceUnit}${studyUnit} | score=${r.score.toFixed(2)}`;
    return `${header}\n${r.content}\n${source}`;
  });

  const footer =
    shortTags != null
      ? `\n\n---\nUse paperId for get_paper_details/get_references. Cite evidence in your report with the [E#] tag shown at the start of each result (e.g. [E1]) — copy it exactly.`
      : `\n\n---\nUse paperId for get_paper_details/get_references/find_similar. Use objectId (e.g. [ctx-xxxxxxxx]) for citations in reports.`;
  const unitInstruction =
    shortTags != null
      ? " Results sharing sourceUnit are the same bibliographic paper and count once. A paper and registry sharing studyUnit are not independent confirmation."
      : "";
  return blocks.join("\n\n") + footer + unitInstruction;
}

// ── LLM Argument Sanitizer ─────────────────────────────────

/**
 * Fix common LLM tool call argument mistakes before Zod validation.
 *
 * Known issues (from StepFun, Qwen, Gemini, smaller models):
 * 1. Double-encoded arrays/objects: {"arr": "[\"a\"]"} → {"arr": ["a"]}
 * 2. String numbers: {"count": "5"} → {"count": 5}
 * 3. String booleans: {"flag": "true"} → {"flag": true}
 * 4. Single value where array expected: handled by Zod coercion at schema level
 *
 * Applied recursively to all values in the parsed argument object.
 */
export function sanitizeLlmArgs(value: unknown): unknown {
  if (value == null) return value;

  // String values: try to unwrap double-encoded JSON
  if (typeof value === "string") {
    const trimmed = value.trim();
    // Double-encoded array: "[\"a\", \"b\"]" or '[1, 2]'
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) return parsed.map(sanitizeLlmArgs);
      } catch {
        /* not valid JSON, keep as string */
      }
    }
    // Double-encoded object: "{\"key\": \"val\"}"
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (typeof parsed === "object" && parsed != null && !Array.isArray(parsed)) {
          return sanitizeLlmArgs(parsed);
        }
      } catch {
        /* not valid JSON, keep as string */
      }
    }
    // String "true"/"false" → boolean
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    // String number (only pure integers/decimals, not IDs like "cand-27")
    if (/^-?\d+(\.\d+)?$/.test(trimmed) && trimmed.length <= 15) {
      return Number(trimmed);
    }
    return value;
  }

  // Recursively sanitize arrays
  if (Array.isArray(value)) {
    return value.map(sanitizeLlmArgs);
  }

  // Recursively sanitize object values
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = sanitizeLlmArgs(v);
    }
    return result;
  }

  return value;
}
