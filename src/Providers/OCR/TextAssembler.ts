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
import { resolveResource } from "@/Lib/Paths";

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
  const dictPath = resolveResource("english-words-10k.txt");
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

/** How the document writes words where no line break interferes: whole words, and hyphenated compounds within a line. */
interface HyphenEvidence {
  words: Map<string, number>;
  compounds: Map<string, number>;
}

function collectHyphenEvidence(regions: ContentRegion[]): HyphenEvidence {
  const evidence: HyphenEvidence = { words: new Map(), compounds: new Map() };
  const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const region of regions) {
    let brokenBefore = false;
    for (const text of region.lines.length > 0 ? region.lines.map((l) => l.text) : [region.content]) {
      const lower = text.toLowerCase().trim();
      // The pieces on either side of a line-end hyphen are fragments, not uses of a word.
      const brokenAfter = /\p{L}[-\u00ad\u2010\u2011]$/u.test(lower);
      const words = [...lower.matchAll(/\p{L}+/gu)].map(([word]) => word);
      words.forEach((word, i) => {
        if (!(i === 0 && brokenBefore) && !(i === words.length - 1 && brokenAfter)) count(evidence.words, word);
      });
      brokenBefore = brokenAfter;
      for (const [run] of lower.matchAll(/\p{L}+(?:[-‐‑]\p{L}+)+/gu)) {
        const parts = run.split(/[-‐‑]/);
        for (let i = 1; i < parts.length; i++) count(evidence.compounds, `${parts[i - 1]}-${parts[i]}`);
      }
    }
  }
  return evidence;
}

function shouldDehyphenate(before: string, after: string, evidence: HyphenEvidence): boolean {
  const lowerBefore = before.toLowerCase();
  const lowerAfter = after.toLowerCase();
  const compound = `${lowerBefore}-${lowerAfter}`;

  // Check exact compound match
  if (ACADEMIC_COMPOUNDS.has(compound)) return false;

  // Next word starts with uppercase → proper noun or new sentence, keep hyphen
  if (after.length > 0 && /[A-Z]/.test(after[0]!)) return false;

  // Numbers on either side → chemical/technical notation (IC50-dependent, 2D-gel)
  if (/\d/.test(before) || /\d/.test(after)) return false;

  // Greek letters or single capital letters → keep (e.g., α-helix, N-terminal)
  if (/^[α-ωΑ-Ω]$/.test(before) || /^[A-Z]$/.test(before)) return false;

  // A single letter can be a scientific symbol; require lexical evidence below.

  // The document's own usage decides first: the same word set whole elsewhere ("ablation"), or the
  // compound written with its hyphen inside a line ("non-small"). Domain words are rarely in a dictionary.
  const joinedUses = evidence.words.get(lowerBefore + lowerAfter) ?? 0;
  const compoundUses = evidence.compounds.get(compound) ?? 0;
  if (joinedUses !== compoundUses) return joinedUses > compoundUses;

  // Tier 1: Dictionary lookup (Freiburg thesis), ahead of prefixes: "re-view" and "pro-vides" are words
  // split by a line break, not compounds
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

  // A prefix that forms real compounds keeps its hyphen when nothing above says otherwise
  if (HYPHEN_PREFIXES.has(lowerBefore)) return false;

  // With no evidence either way, two whole words make a compound ("statin-induced", "age-related");
  // a word broken by the line leaves fragments ("preva-lence", "metab-olite"), joined back. Words are
  // known from the dictionary or from their whole uses in this document.
  const isWord = (word: string) => dict.has(word) || (evidence.words.get(word) ?? 0) > 0;
  if (isWord(lowerBefore) && isWord(lowerAfter)) return false;
  return /^\p{Ll}{2,}$/u.test(before) && /^\p{Ll}{2,}$/u.test(after);
}

// ── Text assembly (MinerU _merge_para_text simplified) ──────

/**
 * Assemble a ContentRegion's lines into final content text.
 * CJK lines: no space between lines. Western: space between lines.
 * Handles dehyphenation at line boundaries.
 */
export function assembleRegionText(region: ContentRegion, evidence: HyphenEvidence): string {
  if (region.lines.length === 0) return region.content;

  const texts = region.lines.map((l) => l.text.trim()).filter((t) => t.length > 0);
  if (texts.length === 0) return region.content;

  const cjk = isCjkDominant(texts.join(""));
  const parts: string[] = [];
  for (let i = 0; i < texts.length; i++) {
    const original = texts[i]!;
    let current = original.replace(/\u00ad/g, "");
    const nextLine = texts[i + 1] ?? "";
    let separator = cjk ? "" : " ";
    if (!cjk && nextLine.length > 0) {
      // Soft hyphens are explicit discretionary break marks, including rare words.
      if (/\p{L}\u00ad$/u.test(original) && /^\p{L}/u.test(nextLine)) {
        separator = "";
      } else if (isHyphenAtLineEnd(current)) {
        const before = current.trimEnd().slice(0, -1);
        const lastWord = before.match(/[\p{L}\p{N}]+$/u)?.[0] ?? "";
        const firstWord = nextLine.match(/^[\p{L}\p{N}]+/u)?.[0] ?? "";
        if (lastWord.length > 0 && firstWord.length > 0) {
          if (shouldDehyphenate(lastWord, firstWord, evidence)) current = before;
          // Keep a genuine or uncertain compound's hyphen, without a spurious space.
          separator = "";
        } else if (/(?:^|\s)-$/.test(current) && /^\d/.test(nextLine)) {
          separator = "";
        }
      }
    }
    parts.push(current);
    if (i < texts.length - 1) parts.push(separator);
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
    if (r.type !== "table" || r.imagePath != null) return true;
    // Strip markdown table structure characters, check if any content remains
    const stripped = r.content.replace(/[|\-\s:]/g, "").trim();
    return stripped.length > 5;
  });
}

// ── Short region filtering (pre-embedding) ──────────────────

/**
 * Keep short evidence fragments and explicit headings. A short author name,
 * number or sentence ending may complete the adjacent paragraph; converting it
 * into a caption silently removes evidence and invents a section title.
 */
export function filterShortRegions(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter(
    (region) => region.type === "image" || region.imagePath != null || region.content.trim().length > 0,
  );
}

// ── Full text assembly pipeline ─────────────────────────────

/** Reassemble all text regions using CJK-aware line joining + dehyphenation */
export function assembleAllRegionTexts(regions: ContentRegion[]): ContentRegion[] {
  const evidence = collectHyphenEvidence(regions);
  return regions.map((r) => {
    if (r.type !== "text" || r.lines.length === 0) return r;
    const assembled = assembleRegionText(r, evidence);
    if (assembled === r.content) return r;
    return { ...r, content: assembled };
  });
}
