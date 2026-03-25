/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Post-processing for locally extracted ContentRegion[].
 * Fixes: watermark removal, empty regions, duplicate text, abstract detection.
 */

import type { ContentRegion } from "@/Types/Retrieval";

/**
 * Apply all post-processing steps to extracted regions.
 */
export function postProcessRegions(regions: ContentRegion[], pageCount: number): ContentRegion[] {
  let result = regions;
  result = removeEmptyRegions(result);
  result = removeWatermarks(result, pageCount);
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
function removeWatermarks(regions: ContentRegion[], pageCount: number): ContentRegion[] {
  const watermarkLines = new Set<string>();

  // Strategy 1: Cross-page repetition detection
  if (pageCount >= 3) {
    const linePageSets = new Map<string, Set<number>>();
    for (const r of regions) {
      if (r.type !== "text" && r.type !== "table") continue;
      for (const line of r.content.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length < 5) continue;
        const existing = linePageSets.get(trimmed);
        if (existing != null) {
          existing.add(r.pageNum);
        } else {
          linePageSets.set(trimmed, new Set([r.pageNum]));
        }
      }
    }

    const threshold = pageCount * 0.4; // 40% instead of 50% — catches more watermarks
    for (const [text, pages] of linePageSets) {
      if (pages.size > threshold) {
        watermarkLines.add(text);
      }
    }
  }

  // Strategy 2: Publisher URL pattern matching (works even on few pages)
  for (const r of regions) {
    if (r.type !== "text" && r.type !== "table") continue;
    for (const line of r.content.split("\n")) {
      const trimmed = line.trim();
      if (WATERMARK_URL_PATTERNS.some((p) => p.test(trimmed))) {
        watermarkLines.add(trimmed);
      }
    }
  }

  if (watermarkLines.size === 0) return regions;

  return regions
    .map((r) => {
      if (r.type !== "text" && r.type !== "table") return r;
      const cleanedLines = r.content
        .split("\n")
        .filter((line) => !watermarkLines.has(line.trim()))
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
    // Pass 1: Exact content duplicates on same page
    const seenContent = new Map<string, number>(); // content → first index
    for (const { region, index } of pageRegions) {
      if (region.type !== "text") continue;
      const key = region.content.trim();
      if (key.length < 5) continue;
      const existing = seenContent.get(key);
      if (existing != null) {
        // Keep the one with caption, or the first one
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

    // Pass 2: Substring containment (A ⊂ B, keep B)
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
          // shorter is contained in longer — remove shorter unless shorter has a caption and longer doesn't
          if (shorter.region.caption != null && longer.region.caption == null) {
            // Keep shorter (it's a titled section), remove longer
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

/**
 * Detect abstract section on page 0-1.
 * Multiple strategies:
 * 1. Section-header caption containing "Abstract" / "摘要"
 * 2. Text content starting with "Abstract" on page 0-1
 */
function detectAbstract(regions: ContentRegion[]): ContentRegion[] {
  let abstractFound = false;
  let abstractPageNum = -1;

  return regions.map((r) => {
    if (abstractFound && r.pageNum !== abstractPageNum) {
      abstractFound = false; // only mark on the abstract page
    }

    // Strategy 1: Section-header caption
    if (!abstractFound && r.pageNum <= 1 && r.caption != null) {
      const captionLower = r.caption.toLowerCase();
      if (captionLower.includes("abstract") || captionLower.includes("摘要") || captionLower.includes("摘 要")) {
        abstractFound = true;
        abstractPageNum = r.pageNum;
        return { ...r, caption: "Abstract" };
      }
    }

    // Strategy 2: Text content starting with "Abstract"
    if (!abstractFound && r.pageNum <= 1 && r.type === "text" && r.content.length > 50) {
      const start = r.content.trimStart().slice(0, 20).toLowerCase();
      if (start.startsWith("abstract")) {
        abstractFound = true;
        abstractPageNum = r.pageNum;
        return { ...r, caption: "Abstract" };
      }
    }

    // Mark following text on abstract page as abstract body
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
