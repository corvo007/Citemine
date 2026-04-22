/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Post-processing for locally extracted ContentRegion[].
 * Pipeline: empty removal → watermark → boilerplate → MinerU para_split → text assembly →
 *           short filter → empty tables → dedup → abstract detection.
 */

import type { ContentRegion } from "@/Types/Retrieval";
import { paraSplit } from "./ParaSplit";
import {
  assembleAllRegionTexts,
  removePublisherBoilerplate,
  filterEmptyTables,
  filterShortRegions,
} from "./TextAssembler";

/**
 * Full post-processing for LocalExtractor regions (MuPDF raw output).
 * Includes paraSplit + text assembly which are only needed for raw line-level input.
 */
export function postProcessLocalRegions(
  regions: ContentRegion[],
  pageCount: number,
  defaultPageWidth?: number,
): ContentRegion[] {
  let result = regions;
  result = removeEmptyRegions(result);
  result = removeLineNumbers(result);
  result = removeWatermarks(result, pageCount);
  result = removePublisherBoilerplate(result);
  result = paraSplit(result, defaultPageWidth);
  result = assembleAllRegionTexts(result);
  result = splitOversizedRegions(result);
  result = filterShortRegions(result);
  result = filterEmptyTables(result);
  result = removeDuplicateRegions(result);
  result = detectAbstract(result);
  return result;
}

/**
 * Lightweight post-processing for online OCR regions (PaddleOCR/GLM-OCR/MinerU).
 * Skips paraSplit + text assembly + line numbers (already handled by OCR API markdown).
 */
export function postProcessOnlineRegions(regions: ContentRegion[], pageCount: number): ContentRegion[] {
  let result = regions;
  result = removeEmptyRegions(result);
  result = removeWatermarks(result, pageCount);
  result = filterShortRegions(result);
  result = filterEmptyTables(result);
  result = removeDuplicateRegions(result);
  result = detectAbstract(result);
  return result;
}

// ── 1. Remove empty text regions ────────────────────────────

function removeEmptyRegions(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter((r) => {
    if (r.type === "image") return true;
    return r.content.trim().length > 0;
  });
}

// ── 1b. Line number removal ───────────────────────────────

/**
 * Detect and remove manuscript line numbers.
 * Line numbers are 1-4 digit standalone blocks at a consistent x-coordinate,
 * appearing on multiple pages. Common in pre-print / journal submission PDFs.
 */
function removeLineNumbers(regions: ContentRegion[]): ContentRegion[] {
  // Collect candidate line-number regions: short text that is purely digits
  const LINE_NUM_RE = /^\d{1,4}$/;
  const candidates = regions.filter(
    (r) => r.type === "text" && LINE_NUM_RE.test(r.content.trim()) && r.lines.length === 1,
  );

  if (candidates.length < 10) return regions; // too few to be line numbers

  // Check if candidates cluster at a consistent x-coordinate (within 5pt)
  const xPositions = candidates.map((r) => Math.round(r.bbox.x1));
  const xFreq = new Map<number, number>();
  for (const x of xPositions) {
    // Group within 5pt buckets
    const bucket = Math.round(x / 5) * 5;
    xFreq.set(bucket, (xFreq.get(bucket) ?? 0) + 1);
  }

  // Find the dominant x-position
  let bestX = 0;
  let bestCount = 0;
  for (const [x, count] of xFreq) {
    if (count > bestCount) {
      bestX = x;
      bestCount = count;
    }
  }

  // If >60% of digit-only blocks cluster at the same x → line numbers
  if (bestCount < candidates.length * 0.6) return regions;

  // Remove all digit-only single-line blocks near that x-coordinate
  const removeSet = new Set<ContentRegion>();
  for (const r of candidates) {
    const bucket = Math.round(r.bbox.x1 / 5) * 5;
    if (Math.abs(bucket - bestX) <= 5) removeSet.add(r);
  }

  if (removeSet.size < 10) return regions;
  return regions.filter((r) => !removeSet.has(r));
}

// ── 1c. Split oversized text regions ──────────────────────

const MAX_REGION_CHARS = 2000;
const SENTENCE_END_RE = /[.!?。！？]\s/g;

/**
 * Split text regions exceeding MAX_REGION_CHARS at sentence boundaries.
 * Prevents entire pages from becoming a single chunk (hurts retrieval precision).
 */
function splitOversizedRegions(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  for (const r of regions) {
    if (r.type !== "text" || r.content.length <= MAX_REGION_CHARS) {
      result.push(r);
      continue;
    }

    // Find sentence boundaries
    const text = r.content;
    const splits: number[] = [];
    let match;
    while ((match = SENTENCE_END_RE.exec(text)) !== null) {
      splits.push(match.index + match[0].length);
    }

    if (splits.length === 0) {
      result.push(r); // no sentence boundary found, keep as-is
      continue;
    }

    // Greedy split: accumulate sentences until exceeding limit
    let start = 0;
    for (const splitPos of splits) {
      if (splitPos - start >= MAX_REGION_CHARS && start < splitPos) {
        result.push({ ...r, content: text.slice(start, splitPos).trim(), lines: [] });
        start = splitPos;
      }
    }
    // Remainder
    if (start < text.length) {
      result.push({ ...r, content: text.slice(start).trim(), lines: [] });
    }
  }
  return result;
}

// ── 2. Watermark / repeated header-footer detection ─────────

/** Common publisher watermark URL patterns. */
const WATERMARK_URL_PATTERNS = [
  /https?:\/\/onlinelibrary\.wiley\.com\//i,
  /https?:\/\/doi\.org\//i,
  /Downloaded from/i,
  /Terms of Use/i,
  /This article is protected by copyright/i,
  /Authorized licensed use limited to/i,
  /Published by.*(?:Elsevier|Wiley|Springer|IEEE|ACM|Nature|Oxford|Cambridge)/i,
];

/**
 * Detect and remove watermarks using two strategies:
 * 1. Cross-page repetition: text appearing on >40% of pages
 * 2. Publisher URL pattern matching: known watermark signatures
 */
/** Normalize text for fuzzy watermark matching: fullwidth→halfwidth, collapse whitespace, lowercase */
function normalizeForWatermark(text: string): string {
  return text
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)) // fullwidth → halfwidth
    .replace(/\u3000/g, " ") // fullwidth space → halfwidth
    .replace(/\s+/g, " ") // collapse whitespace
    .trim()
    .toLowerCase();
}

function removeWatermarks(regions: ContentRegion[], pageCount: number): ContentRegion[] {
  const watermarkNormalized = new Set<string>();
  // Map: normalized → set of original strings (for removal pass)
  const normToOriginals = new Map<string, Set<string>>();

  // Strategy 1: Cross-page repetition detection (fuzzy: normalized text as key)
  if (pageCount >= 3) {
    const linePageSets = new Map<string, Set<number>>();
    for (const r of regions) {
      if (r.type !== "text" && r.type !== "table") continue;
      for (const line of r.content.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length < 5) continue;
        const norm = normalizeForWatermark(trimmed);
        if (norm.length < 3) continue;

        const existing = linePageSets.get(norm);
        if (existing != null) {
          existing.add(r.pageNum);
        } else {
          linePageSets.set(norm, new Set([r.pageNum]));
        }
        // Track original text for this normalized form
        const origSet = normToOriginals.get(norm);
        if (origSet != null) origSet.add(trimmed);
        else normToOriginals.set(norm, new Set([trimmed]));
      }
    }

    const threshold = Math.max(3, pageCount * 0.15);
    for (const [norm, pages] of linePageSets) {
      if (pages.size >= threshold) {
        watermarkNormalized.add(norm);
      }
    }
  }

  // Strategy 2: Publisher URL pattern matching (works even on few pages)
  for (const r of regions) {
    if (r.type !== "text" && r.type !== "table") continue;
    for (const line of r.content.split("\n")) {
      const trimmed = line.trim();
      if (WATERMARK_URL_PATTERNS.some((p) => p.test(trimmed))) {
        watermarkNormalized.add(normalizeForWatermark(trimmed));
        const origSet = normToOriginals.get(normalizeForWatermark(trimmed));
        if (origSet != null) origSet.add(trimmed);
        else normToOriginals.set(normalizeForWatermark(trimmed), new Set([trimmed]));
      }
    }
  }

  if (watermarkNormalized.size === 0) return regions;

  return regions
    .map((r) => {
      if (r.type !== "text" && r.type !== "table") return r;
      const cleanedLines = r.content
        .split("\n")
        .filter((line) => !watermarkNormalized.has(normalizeForWatermark(line)))
        .join("\n")
        .trim();
      return { ...r, content: cleanedLines };
    })
    .filter((r) => r.type === "image" || r.content.trim().length > 0);
}

// ── 3. Duplicate region removal ─────────────────────────────

/**
 * Remove duplicate regions on the same page:
 * - Content-based: if text A is a substring of text B (>70% overlap), keep B
 * - Exact duplicates: same content on same page → keep first
 */
function removeDuplicateRegions(regions: ContentRegion[]): ContentRegion[] {
  const byPage = new Map<number, Array<{ region: ContentRegion; index: number }>>();
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i]!;
    const arr = byPage.get(r.pageNum);
    if (arr != null) {
      arr.push({ region: r, index: i });
    } else {
      byPage.set(r.pageNum, [{ region: r, index: i }]);
    }
  }

  const toRemove = new Set<number>();

  for (const pageRegions of byPage.values()) {
    const seenContent = new Map<string, number>();
    for (const { region, index } of pageRegions) {
      if (region.type !== "text") continue;
      const key = region.content.trim();
      if (key.length < 5) continue;
      const existing = seenContent.get(key);
      if (existing != null) {
        const existingRegion = regions[existing]!;
        if (region.caption != null && existingRegion.caption == null) {
          toRemove.add(existing);
          seenContent.set(key, index);
        } else {
          toRemove.add(index);
        }
      } else {
        seenContent.set(key, index);
      }
    }

    const textRegions = pageRegions.filter(
      (p) => p.region.type === "text" && !toRemove.has(p.index) && p.region.content.length > 10,
    );
    for (let i = 0; i < textRegions.length; i++) {
      if (toRemove.has(textRegions[i]!.index)) continue;
      for (let j = i + 1; j < textRegions.length; j++) {
        if (toRemove.has(textRegions[j]!.index)) continue;
        const a = textRegions[i]!;
        const b = textRegions[j]!;
        const shorter = a.region.content.length <= b.region.content.length ? a : b;
        const longer = a.region.content.length > b.region.content.length ? a : b;
        if (
          longer.region.content.includes(shorter.region.content) &&
          shorter.region.content.length > longer.region.content.length * 0.5
        ) {
          if (shorter.region.caption != null && longer.region.caption == null) {
            toRemove.add(longer.index);
          } else {
            toRemove.add(shorter.index);
          }
        }
      }
    }
  }

  return regions.filter((_, i) => !toRemove.has(i));
}

// ── 4. Abstract detection ───────────────────────────────────

function detectAbstract(regions: ContentRegion[]): ContentRegion[] {
  let abstractFound = false;
  let abstractPageNum = -1;

  return regions.map((r) => {
    if (abstractFound && r.pageNum !== abstractPageNum) {
      abstractFound = false;
    }

    if (!abstractFound && r.pageNum <= 1 && r.caption != null) {
      const captionLower = r.caption.toLowerCase();
      if (captionLower.includes("abstract") || captionLower.includes("摘要") || captionLower.includes("摘 要")) {
        abstractFound = true;
        abstractPageNum = r.pageNum;
        return { ...r, caption: "Abstract" };
      }
    }

    if (!abstractFound && r.pageNum <= 1 && r.type === "text" && r.content.length > 50) {
      const start = r.content.trimStart().slice(0, 20).toLowerCase();
      if (start.startsWith("abstract")) {
        abstractFound = true;
        abstractPageNum = r.pageNum;
        return { ...r, caption: "Abstract" };
      }
    }

    if (
      abstractFound &&
      r.pageNum === abstractPageNum &&
      r.type === "text" &&
      r.caption == null &&
      r.content.length > 50
    ) {
      abstractFound = false;
      return { ...r, caption: "Abstract" };
    }

    return r;
  });
}
