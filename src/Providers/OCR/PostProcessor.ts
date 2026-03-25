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
    if (r.type === "image") return true; // images have no text content
    return r.content.trim().length > 0;
  });
}

// ── 2. Watermark / repeated header-footer detection ─────────

/**
 * Detect and remove text that appears on >50% of pages.
 * These are typically watermarks, copyright notices, or running headers/footers.
 */
function removeWatermarks(regions: ContentRegion[], pageCount: number): ContentRegion[] {
  if (pageCount < 3) return regions; // too few pages to detect patterns

  // Count how many distinct pages each text line appears on
  const linePageSets = new Map<string, Set<number>>();
  for (const r of regions) {
    if (r.type !== "text") continue;
    for (const line of r.content.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.length < 5) continue; // skip very short lines
      const existing = linePageSets.get(trimmed);
      if (existing != null) {
        existing.add(r.pageNum);
      } else {
        linePageSets.set(trimmed, new Set([r.pageNum]));
      }
    }
  }

  // Lines appearing on >50% of pages are watermarks
  const threshold = pageCount * 0.5;
  const watermarks = new Set<string>();
  for (const [text, pages] of linePageSets) {
    if (pages.size > threshold) {
      watermarks.add(text);
    }
  }

  if (watermarks.size === 0) return regions;

  // Remove watermark lines from all regions
  return regions
    .map((r) => {
      if (r.type !== "text" && r.type !== "table") return r;
      const cleanedLines = r.content
        .split("\n")
        .filter((line) => !watermarks.has(line.trim()))
        .join("\n")
        .trim();
      return { ...r, content: cleanedLines };
    })
    .filter((r) => r.type === "image" || r.content.trim().length > 0);
}

// ── 3. Duplicate region removal (cross-class IoU) ───────────

/**
 * Remove duplicate regions where two detections of different classes
 * overlap significantly (IoU > 0.5). Keep the more specific one.
 *
 * Priority: Section-header > Title > Text > Formula > List-item
 */
function removeDuplicateRegions(regions: ContentRegion[]): ContentRegion[] {
  // Group by page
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
    for (let i = 0; i < pageRegions.length; i++) {
      if (toRemove.has(pageRegions[i]!.index)) continue;
      for (let j = i + 1; j < pageRegions.length; j++) {
        if (toRemove.has(pageRegions[j]!.index)) continue;

        const a = pageRegions[i]!.region;
        const b = pageRegions[j]!.region;

        // Check content similarity (exact or near-exact match)
        if (a.type === "text" && b.type === "text" && a.content.length > 10 && b.content.length > 10) {
          const shorter = a.content.length < b.content.length ? a.content : b.content;
          const longer = a.content.length >= b.content.length ? a.content : b.content;
          if (longer.includes(shorter) && shorter.length > longer.length * 0.7) {
            // Near-duplicate: keep the one with caption (Section-header/Title) or the longer one
            if (a.caption != null && b.caption == null) {
              toRemove.add(pageRegions[j]!.index);
            } else if (b.caption != null && a.caption == null) {
              toRemove.add(pageRegions[i]!.index);
            } else {
              // Keep longer
              const removeIdx = a.content.length >= b.content.length ? pageRegions[j]!.index : pageRegions[i]!.index;
              toRemove.add(removeIdx);
            }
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
 * If a Section-header caption contains "abstract" (case-insensitive),
 * mark the following text regions as abstract.
 */
function detectAbstract(regions: ContentRegion[]): ContentRegion[] {
  let abstractFound = false;
  let abstractPageNum = -1;

  return regions.map((r) => {
    // Look for "Abstract" section header on page 0-1
    if (!abstractFound && r.pageNum <= 1 && r.caption != null) {
      const captionLower = r.caption.toLowerCase();
      if (captionLower.includes("abstract") || captionLower.includes("摘要") || captionLower.includes("摘 要")) {
        abstractFound = true;
        abstractPageNum = r.pageNum;
        return { ...r, caption: "Abstract" };
      }
    }

    // If previous region was abstract header, mark following text on same page as abstract body
    if (
      abstractFound &&
      r.pageNum === abstractPageNum &&
      r.type === "text" &&
      r.caption == null &&
      r.content.length > 50
    ) {
      abstractFound = false; // only mark the first substantial text after abstract header
      return { ...r, caption: "Abstract" };
    }

    return r;
  });
}
