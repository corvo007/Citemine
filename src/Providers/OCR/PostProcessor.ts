/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Post-processing for locally extracted ContentRegion[].
 * Pipeline (PPV3 era): empty removal → watermark → section-header collapse →
 *                       para_split → text assembly → short filter → empty tables → dedup.
 *
 * Removed steps (now handled by PPV3 25-class detection in LocalExtractor):
 * - removeLineNumbers — PPV3 `number`/`aside_text` filtered upstream
 * - removePublisherBoilerplate — PPV3 `header`/`footer` filtered upstream
 * - detectAbstract — PPV3 `abstract` class assigns layoutLabel directly
 */

import type { ContentRegion } from "@/Types/Retrieval";
import { paraSplit } from "./ParaSplit";
import { assembleAllRegionTexts, filterEmptyTables, filterShortRegions } from "./TextAssembler";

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
  result = removeWatermarks(result, pageCount);
  result = collapseSpuriousSectionHeaders(result);
  result = mergeAbstractRegions(result);
  result = paraSplit(result, defaultPageWidth);
  result = assembleAllRegionTexts(result);
  result = filterShortRegions(result);
  result = filterEmptyTables(result);
  result = removeDuplicateRegions(result);
  return result;
}

/**
 * Lightweight post-processing for online OCR regions (PaddleOCR/GLM-OCR/MinerU).
 * Skips paraSplit + text assembly (already handled by OCR API markdown).
 */
export function postProcessOnlineRegions(regions: ContentRegion[], pageCount: number): ContentRegion[] {
  let result = regions;
  result = removeEmptyRegions(result);
  result = removeWatermarks(result, pageCount);
  result = filterShortRegions(result);
  result = filterEmptyTables(result);
  result = removeDuplicateRegions(result);
  return result;
}

// ── 1. Remove empty text regions ────────────────────────────

function removeEmptyRegions(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter((r) => {
    if (r.type === "image") return true;
    return r.content.trim().length > 0;
  });
}

// ── 1b. Collapse spurious Section-header runs ────────────────

/**
 * CJK PDFs via MuPDF often produce one block per line, and bold lines at body-size
 * get misclassified as Section-header. This creates runs of 3+ consecutive short
 * Section-headers on the same page (e.g., abstract lines). Re-label them as Text
 * so ParaSplit can merge them into paragraphs.
 */
function collapseSpuriousSectionHeaders(regions: ContentRegion[]): ContentRegion[] {
  const MAX_CHARS = 150;
  const MIN_RUN = 3;
  let i = 0;
  while (i < regions.length) {
    if (regions[i]!.layoutLabel !== "Section-header" || regions[i]!.content.length >= MAX_CHARS) {
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < regions.length &&
      regions[j]!.layoutLabel === "Section-header" &&
      regions[j]!.pageNum === regions[i]!.pageNum &&
      regions[j]!.content.length < MAX_CHARS
    ) {
      j++;
    }
    if (j - i >= MIN_RUN) {
      for (let k = i; k < j; k++) {
        regions[k] = { ...regions[k]!, layoutLabel: "Text", caption: null };
      }
    }
    i = j;
  }
  return regions;
}

// ── 1d. Merge consecutive Abstract regions on the same page ──

function mergeAbstractRegions(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  let i = 0;
  while (i < regions.length) {
    if (regions[i]!.layoutLabel !== "Abstract" || regions[i]!.type !== "text") {
      result.push(regions[i]!);
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < regions.length &&
      regions[j]!.layoutLabel === "Abstract" &&
      regions[j]!.type === "text" &&
      regions[j]!.pageNum === regions[i]!.pageNum
    ) {
      j++;
    }
    if (j - i === 1) {
      result.push(regions[i]!);
    } else {
      const merged = regions.slice(i, j);
      result.push({
        ...merged[0]!,
        content: merged.map((r) => r.content).join("\n"),
        caption: "Abstract",
        bbox: {
          x1: Math.min(...merged.map((r) => r.bbox.x1)),
          y1: merged[0]!.bbox.y1,
          x2: Math.max(...merged.map((r) => r.bbox.x2)),
          y2: merged[merged.length - 1]!.bbox.y2,
        },
        lines: merged.flatMap((r) => r.lines),
      });
    }
    i = j;
  }
  return result;
}

// ── 2. Watermark / repeated header-footer detection ─────────

const WATERMARK_URL_PATTERNS = [
  /https?:\/\/onlinelibrary\.wiley\.com\//i,
  /https?:\/\/doi\.org\//i,
  /Downloaded from/i,
  /Terms of Use/i,
  /This article is protected by copyright/i,
  /Authorized licensed use limited to/i,
  /Published by.*(?:Elsevier|Wiley|Springer|IEEE|ACM|Nature|Oxford|Cambridge)/i,
];

function normalizeForWatermark(text: string): string {
  return text
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\d+/g, "#");
}

function removeWatermarks(regions: ContentRegion[], pageCount: number): ContentRegion[] {
  const watermarkNormalized = new Set<string>();
  const normToOriginals = new Map<string, Set<string>>();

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
