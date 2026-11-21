/**
 * Pure utility functions for LLM tool-calling agents.
 * No I/O, no state.
 */

import type { z } from "zod";
import type { RetrieveResult } from "@/Types/Library";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";

export function formatChunkLabel(chunkIndex: number): string {
  return `chunk ${chunkIndex}`;
}

// ── Evidence Block Formatting ──────────────────────────────

/**
 * Abstracts for the study context of DR results: `byPaper` holds those not yet given to this agent;
 * `given` maps each paper whose abstract the agent has read to the passage that carried it, and grows here.
 */
export interface PaperAbstracts {
  byPaper: Map<string, string>;
  given: Map<string, string>;
}

/** The abstract with a paper's first passage (passages rarely name species, design or population), a
 *  pointer back with its later ones; an abstract-only paper's passages are its abstract already. */
function studyContextLine(r: RetrieveResult, ref: string, abstracts: PaperAbstracts | undefined): string {
  if (abstracts == null || !r.fullTextAvailable) return "";
  const earlier = abstracts.given.get(r.paperId);
  if (earlier != null) return `Study context: same paper as ${earlier}\n`;
  const text = abstracts.byPaper.get(r.paperId);
  if (text == null) return "";
  abstracts.given.set(r.paperId, ref);
  return `Study context (abstract): ${text}\n`;
}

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
export function formatEvidenceBlocks(
  results: RetrieveResult[],
  shortTags?: ShortTagRegistry,
  shown?: Set<string>,
  abstracts?: PaperAbstracts,
): string {
  if (results.length === 0) return "No evidence found for this query.";

  const blocks = results.map((r, i) => {
    // With a section registry: cite by short, section-stable [E#] (copy-reliable). Otherwise: [E{index}].
    const label = shortTags != null ? `[${shortTags.tagFor(r.objectId)}]` : `[E${i + 1}]`;
    // A chunk this agent has already read in full is referenced, not resent: its text is in the
    // context above, and resending it is a cache miss of the chunk's full length every time.
    if (shown != null) {
      if (shown.has(r.objectId)) {
        const ref = shortTags != null ? "" : ` | objectId: ${r.objectId}`;
        const fnNote =
          r.sentenceFunctions != null && r.sentenceFunctions.length > 0
            ? ` | classifier sentence functions: ${r.sentenceFunctions.join(", ")}`
            : "";
        return `${label} ${r.paperTitle} (${r.year}), ${formatChunkLabel(r.chunkIndex)}${ref} | shown above, full text unchanged${fnNote}`;
      }
      shown.add(r.objectId);
    }
    const journalName = r.journal.trim().length > 0 ? r.journal : "journal n/a";
    const journal = r.quartile != null ? `${journalName} (${r.quartile})` : journalName;
    const ifStr = r.impactFactor != null ? `, IF=${r.impactFactor.toFixed(1)}` : "";
    const authorStr = r.authors.length > 0 ? `${r.authors[0]}${r.authors.length > 1 ? " et al." : ""}` : "";
    const header =
      authorStr.length > 0
        ? `${label} ${authorStr} (${r.year}). "${r.paperTitle}". ${journal}${ifStr}`
        : `${label} ${r.paperTitle} (${r.year}), ${journal}${ifStr}`;
    const chunk = `, ${formatChunkLabel(r.chunkIndex)}`;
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
    const source = `paperId: ${r.paperId}${idPart}${chunk}${typeTag}${doiStr}${pmidStr}${ftTag}${sourceUnit}${studyUnit} | retrieval score=${r.score.toFixed(2)}`;
    // Stable short tags name the passage; per-call [E#] repeat across calls, so the objectId does.
    const context = studyContextLine(r, shortTags != null ? label : `objectId ${r.objectId}`, abstracts);
    const sentenceFnLine =
      r.sentenceFunctions != null && r.sentenceFunctions.length > 0
        ? `Sentence functions labelled by the local classifier: ${r.sentenceFunctions.join(", ")}\n`
        : "";
    return `${header}\n${context}${sentenceFnLine}${r.content}\n${source}`;
  });

  // Whose number it is (lesson #81): the search's own ranking, not a verdict that the passage answers.
  const scoreNote =
    " Retrieval score is the search ranking's topic-similarity score (reranker, or rank fusion without one), not a judgment that a passage answers the question.";
  const footer =
    shortTags != null
      ? `\n\n---\nUse paperId for get_paper_details/get_references. Cite evidence in your report with the [E#] tag shown at the start of each result (e.g. [E1]) — copy it exactly.${scoreNote}`
      : `\n\n---\nUse paperId for get_paper_details/get_references/find_similar. Use objectId (e.g. [ctx-xxxxxxxx]) for citations in reports.${scoreNote}`;
  const unitInstruction =
    shortTags != null
      ? " Results sharing sourceUnit are the same bibliographic paper and count once. A paper and registry sharing studyUnit are not independent confirmation."
      : "";
  return blocks.join("\n\n") + footer + unitInstruction;
}

// ── LLM Argument Sanitizer ─────────────────────────────────

/**
 * Fix structural LLM tool call argument mistakes before Zod validation.
 *
 * Known issues (from StepFun, Qwen, Gemini, smaller models):
 * 1. Double-encoded arrays/objects: {"arr": "[\"a\"]"} → {"arr": ["a"]}
 * 2. Single value where array expected: repaired by schema-directed `parseLlmArgs`
 *
 * Scalar types are repaired by `parseLlmArgs`, which follows the target schema. Coercing every
 * digit-only string here turned PubChem CIDs and year-like queries into numbers.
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

const REPAIRABLE_TYPES = ["number", "boolean", "string", "array"] as const;
type TypeRepair = { path: PropertyKey[]; expected: (typeof REPAIRABLE_TYPES)[number] };
const NO_REPAIR = Symbol("no-repair");

function collectTypeRepairs(issues: readonly z.core.$ZodIssue[], prefix: PropertyKey[], out: TypeRepair[]): void {
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    if (issue.code === "invalid_union") {
      for (const alternative of issue.errors) collectTypeRepairs(alternative, path, out);
    } else if (issue.code === "invalid_type") {
      const expected = REPAIRABLE_TYPES.find((type) => type === issue.expected);
      if (expected != null) out.push({ path, expected });
    }
  }
}

function repairType(value: unknown, expected: TypeRepair["expected"]): unknown {
  if (expected === "array" && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
    return [value];
  }
  if (expected === "number" && typeof value === "string") {
    const trimmed = value.trim();
    if (/^-?\d+(\.\d+)?$/u.test(trimmed) && trimmed.length <= 15) return Number(trimmed);
  }
  if (expected === "boolean" && typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  if (expected === "string" && (typeof value === "number" || typeof value === "boolean")) return String(value);
  return NO_REPAIR;
}

function isContainer(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && value != null;
}

/**
 * Parse LLM tool arguments, repairing types only where the schema rejects them.
 *
 * Models send `"topK": "10"` and `"id": 56843331` alike. The target type decides the repair:
 * a numeric string becomes a number only for a number field, and an ID field keeps its string.
 * A single primitive becomes a one-item array only for an array field; validation still checks
 * its element type, enum, length and refinements. Missing fields and null are never filled in.
 * Arguments that need no repair, or cannot be repaired, keep the original Zod error.
 */
export function parseLlmArgs<T extends z.ZodType>(schema: T, args: unknown): z.output<T> {
  const first = schema.safeParse(args);
  if (first.success) return first.data;

  const repairs: TypeRepair[] = [];
  collectTypeRepairs(first.error.issues, [], repairs);
  const repaired: unknown = structuredClone(args);
  let changed = false;
  for (const { path, expected } of repairs) {
    const key = path.at(-1);
    let container: unknown = repaired;
    for (const segment of path.slice(0, -1)) container = isContainer(container) ? container[segment] : undefined;
    if (key == null || !isContainer(container) || !Object.hasOwn(container, key)) continue;
    const next = repairType(container[key], expected);
    if (next === NO_REPAIR) continue;
    container[key] = next;
    changed = true;
  }
  if (!changed) throw first.error;
  return schema.parse(repaired);
}
