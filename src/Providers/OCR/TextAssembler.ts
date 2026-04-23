/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * CJK-aware text assembly + dehyphenation — ported from MinerU's _merge_para_text / _join_rendered_span.
 *
 * Handles:
 * - CJK vs Western spacing: CJK lines join without space, Western with space
 * - Line-break dehyphenation: "wa-\n" + "ter" → "water" (unless academic compound)
 * - Publisher boilerplate filtering
 * - Empty table filtering
 * - Short region filtering (pre-embedding)
 */

import type { ContentRegion } from "@/Types/Retrieval";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// ── CJK detection ───────────────────────────────────────────

const CJK_RE = /[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/;

function isCjkDominant(text: string): boolean {
  if (text.length === 0) return false;
  let cjk = 0;
  for (const ch of text) {
    if (CJK_RE.test(ch)) cjk++;
  }
  return cjk / text.length > 0.3;
}

// ── Dehyphenation ───────────────────────────────────────────

const HYPHEN_PREFIXES = new Set([
  // Standard English prefixes that form real hyphenated compounds
  "self",
  "co",
  "ex",
  "anti",
  "non",
  "pre",
  "post",
  "re",
  "semi",
  "sub",
  "multi",
  "cross",
  "well",
  "high",
  "low",
  "long",
  "short",
  "over",
  "under",
  "inter",
  "intra",
  "extra",
  "meta",
  "pseudo",
  "quasi",
  "ultra",
  "super",
  "trans",
  "counter",
  "mid",
  "all",
  "half",
  "neo",
  "pan",
  "pro",
  "vice",
  "bi",
  "tri",
  "mono",
  // Academic/scientific prefixes
  "photo",
  "thermo",
  "electro",
  "bio",
  "nano",
  "micro",
  "macro",
  "poly",
  "oligo",
  "hydro",
  "ferro",
  "immuno",
  "neuro",
  "cardio",
]);

const ACADEMIC_COMPOUNDS = new Set([
  // Biomedical
  "in-vivo",
  "in-vitro",
  "ex-vivo",
  "in-situ",
  "in-silico",
  "dose-response",
  "dose-dependent",
  "dose-limiting",
  "time-dependent",
  "time-course",
  "time-point",
  "concentration-dependent",
  "size-dependent",
  "pH-dependent",
  "structure-activity",
  "structure-function",
  "double-blind",
  "single-blind",
  "open-label",
  "placebo-controlled",
  "randomized-controlled",
  "peer-reviewed",
  "evidence-based",
  "mechanism-based",
  "state-of-the-art",
  "proof-of-concept",
  "well-known",
  "well-established",
  "well-characterized",
  "well-defined",
  "first-line",
  "second-line",
  "third-line",
  "full-text",
  "full-length",
  "full-scale",
  "long-term",
  "short-term",
  "real-time",
  "high-throughput",
  "high-performance",
  "high-resolution",
  "low-cost",
  "low-dose",
  "low-molecular-weight",
  "drug-loaded",
  "drug-resistant",
  "drug-delivery",
  "cell-based",
  "protein-based",
  "polymer-based",
  "water-soluble",
  "water-in-oil",
  "oil-in-water",
  // Chemistry
  "cross-linked",
  "cross-linking",
  "cross-reactivity",
  "acid-base",
  "redox-active",
  "photo-responsive",
  // General scientific
  "so-called",
  "above-mentioned",
  "above-described",
  "two-dimensional",
  "three-dimensional",
  "single-crystal",
  "single-molecule",
  "single-cell",
]);

// ── Dictionary for Tier 1 dehyphenation (Freiburg thesis) ───

let dictionary: Set<string> | null = null;

function getDictionary(): Set<string> {
  if (dictionary != null) return dictionary;
  const dictPath = join(process.cwd(), "resources", "english-words-10k.txt");
  if (!existsSync(dictPath)) {
    dictionary = new Set();
    return dictionary;
  }
  dictionary = new Set(
    readFileSync(dictPath, "utf-8")
      .split("\n")
      .map((w) => w.trim().toLowerCase())
      .filter((w) => w.length > 0),
  );
  return dictionary;
}

function isHyphenAtLineEnd(text: string): boolean {
  const trimmed = text.trimEnd();
  return trimmed.length > 0 && trimmed[trimmed.length - 1] === "-";
}

function shouldDehyphenate(before: string, after: string): boolean {
  const lowerBefore = before.toLowerCase();
  const lowerAfter = after.toLowerCase();
  const compound = `${lowerBefore}-${lowerAfter}`;

  // Check exact compound match
  if (ACADEMIC_COMPOUNDS.has(compound)) return false;

  // Check prefix match
  if (HYPHEN_PREFIXES.has(lowerBefore)) return false;

  // Next word starts with uppercase → proper noun or new sentence, keep hyphen
  if (after.length > 0 && /[A-Z]/.test(after[0]!)) return false;

  // Numbers on either side → chemical/technical notation (IC50-dependent, 2D-gel)
  if (/\d/.test(before) || /\d/.test(after)) return false;

  // Greek letters or single capital letters → keep (e.g., α-helix, N-terminal)
  if (/^[α-ωΑ-Ω]$/.test(before) || /^[A-Z]$/.test(before)) return false;

  // Very short fragment (1 char) → likely a line-break, merge
  if (before.length <= 1) return true;

  // Tier 1: Dictionary lookup (Freiburg thesis — most reliable)
  const dict = getDictionary();
  if (dict.size > 0) {
    const joined = lowerBefore + lowerAfter; // "water"
    const hyphenated = compound; // "self-driving"
    const joinedInDict = dict.has(joined);
    const hyphenatedInDict = dict.has(hyphenated);

    if (joinedInDict && !hyphenatedInDict) return true; // "wa-ter" → "water"
    if (!joinedInDict && hyphenatedInDict) return false; // "self-driving" → keep
    if (joinedInDict && hyphenatedInDict) return true; // ambiguous → prefer joined (more common in line breaks)
    // Neither in dict → fall through to default rule
  }

  // Default: remove hyphen (line-break hyphens are more common than real hyphens in academic text)
  return true;
}

// ── Text assembly (MinerU _merge_para_text simplified) ──────

/**
 * Assemble a ContentRegion's lines into final content text.
 * CJK lines: no space between lines. Western: space between lines.
 * Handles dehyphenation at line boundaries.
 */
export function assembleRegionText(region: ContentRegion): string {
  if (region.lines.length === 0) return region.content;

  const texts = region.lines.map((l) => l.text.trim()).filter((t) => t.length > 0);
  if (texts.length === 0) return region.content;

  const fullText = texts.join("");
  const cjk = isCjkDominant(fullText);

  const parts: string[] = [];
  for (let i = 0; i < texts.length; i++) {
    let current = texts[i]!;

    if (i < texts.length - 1 && !cjk && isHyphenAtLineEnd(current)) {
      // Western text with line-end hyphen
      const before = current.trimEnd().slice(0, -1); // remove trailing hyphen
      const lastWord = before.split(/\s+/).pop() ?? "";
      const nextLine = texts[i + 1] ?? "";
      const firstWord = nextLine.split(/\s+/)[0] ?? "";

      if (shouldDehyphenate(lastWord, firstWord)) {
        // Merge: remove hyphen, next line's first word joins
        parts.push(before);
        continue; // no separator — next line starts with the continuation
      }
    }

    parts.push(current);
    // Add separator between lines
    if (i < texts.length - 1) {
      parts.push(cjk ? "" : " ");
    }
  }

  return parts.join("").replace(/  +/g, " ").trim();
}

// ── Publisher boilerplate patterns ──────────────────────────

const PUBLISHER_BOILERPLATE = [
  /^Contents?\s+lists?\s+(available|accessible)\s+at/i,
  /^Available\s+online\s+at\s+/i,
  /^journal\s+homepage/i,
  /^www\.\w+\.(com|org|net)/i,
  /^https?:\/\/doi\.org\//,
  /^ScienceDirect$/i,
  /^Elsevier\s+(B\.V\.|Ltd|Inc)/i,
  /^Springer[-\s]Nature/i,
  /^©\s*\d{4}\s/,
  /^ISSN\s+\d{4}/,
  /^DOI:\s*10\.\d+/i,
  /^Received\s+\d+\s+\w+\s+\d{4}/i, // "Received 15 January 2025"
  /^Accepted\s+\d+\s+\w+\s+\d{4}/i,
  /^Article\s+history/i,
  /^Keywords?:/i,
  /^Abbreviations?:/i,
  /^\*\s*Corresponding\s+author/i,
  /^E-mail\s+address/i,
];

/** Remove publisher boilerplate from first 2 pages */
export function removePublisherBoilerplate(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter((r) => {
    if (r.type !== "text" || r.pageNum > 1) return true;
    const text = r.content.trim();
    if (text.length > 200) return true; // real content, not boilerplate
    return !PUBLISHER_BOILERPLATE.some((p) => p.test(text));
  });
}

// ── Empty table filtering ───────────────────────────────────

/** Remove tables that have structure markers but no actual content */
export function filterEmptyTables(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter((r) => {
    if (r.type !== "table") return true;
    // Strip markdown table structure characters, check if any content remains
    const stripped = r.content.replace(/[|\-\s:]/g, "").trim();
    return stripped.length > 5;
  });
}

// ── Short region filtering (pre-embedding) ──────────────────

const MIN_TEXT_CHARS = 30;
const MIN_TABLE_CHARS = 10;

/** Filter out regions too short to be useful evidence. Section headings merged into next region's caption. */
export function filterShortRegions(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];

  for (let i = 0; i < regions.length; i++) {
    const r = regions[i]!;

    // Non-text always pass
    if (r.type !== "text") {
      if (r.type === "table") {
        const stripped = r.content.replace(/[|\-\s:]/g, "").trim();
        if (stripped.length < MIN_TABLE_CHARS) continue;
      }
      result.push(r);
      continue;
    }

    const textLen = r.content.replace(/\s/g, "").length;
    if (textLen >= MIN_TEXT_CHARS) {
      result.push(r);
      continue;
    }

    // Short text region — try to merge as caption into next text region
    if (i + 1 < regions.length) {
      const next = regions[i + 1]!;
      if (next.type === "text" && next.caption == null) {
        next.caption = r.content.trim();
        continue; // skip this short region
      }
    }

    // Can't merge — still skip if too short (noise)
    if (textLen < 5) continue;

    // Keep marginal-length regions
    result.push(r);
  }

  return result;
}

// ── Full text assembly pipeline ─────────────────────────────

/** Reassemble all text regions using CJK-aware line joining + dehyphenation */
export function assembleAllRegionTexts(regions: ContentRegion[]): ContentRegion[] {
  return regions.map((r) => {
    if (r.type !== "text" || r.lines.length === 0) return r;
    const assembled = assembleRegionText(r);
    if (assembled === r.content) return r;
    return { ...r, content: assembled };
  });
}
