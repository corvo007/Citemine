/**
 * Post-processing for locally extracted ContentRegion[].
 * Pipeline (PPV3 era): empty removal → watermark → abstract merge →
 *                       para_split → text assembly → short filter → empty tables → dedup.
 *
 * Removed steps (now handled by PPV3 25-class detection in LocalExtractor):
 * - removeLineNumbers — geometry-validated margin sequences filtered upstream
 * - detectAbstract — PPV3 `abstract` class assigns layoutLabel directly
 * - collapseSpuriousSectionHeaders — relabelled runs of 3+ short headings as body text, against bold body lines
 *   the font rule took for headings (05-07). Headings now come from the layout model, and the runs it hit were
 *   real stacked headings ("2 材料和方法 / 2.1 实验材料 / 2.1.1 实验试剂"; 15 runs in 300 PMC papers, 11 in 36
 *   Chinese papers, 12-05).
 */

import type { ContentRegion } from "@/Types/Retrieval";
import { bboxOverlapRatio } from "./BlockLabels";
import { paraSplit } from "./ParaSplit";
import { assembleAllRegionTexts, filterEmptyTables, filterShortRegions } from "./TextAssembler";
import { withTextLines, type PageDimensions } from "./PdfTextGeometry";
import type { TextLine } from "@/Types/Retrieval";

/**
 * Full post-processing for LocalExtractor regions (MuPDF raw output).
 * Includes paraSplit + text assembly which are only needed for raw line-level input.
 */
export function postProcessLocalRegions(
  regions: ContentRegion[],
  pageCount: number,
  defaultPageWidth?: number,
  pageDimensions?: Map<number, PageDimensions>,
): ContentRegion[] {
  let result = regions;
  result = removeEmptyRegions(result);
  result = removeWatermarks(result, pageCount, pageDimensions);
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
    if (r.type === "image" || r.imagePath != null) return true;
    return r.content.trim().length > 0;
  });
}

// ── 1d. Merge consecutive Abstract regions on the same page ──

function mergeAbstractRegions(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  let i = 0;
  while (i < regions.length) {
    const start = regions[i];
    if (start == null) {
      i++;
      continue;
    }
    if (start.layoutLabel !== "Abstract" || start.type !== "text") {
      result.push(start);
      i++;
      continue;
    }
    let j = i + 1;
    while (j < regions.length) {
      const next = regions[j];
      if (next == null || next.layoutLabel !== "Abstract" || next.type !== "text" || next.pageNum !== start.pageNum) {
        break;
      }
      j++;
    }
    if (j - i === 1) {
      result.push(start);
    } else {
      const merged = regions.slice(i, j);
      const last = merged[merged.length - 1] ?? start;
      result.push({
        ...start,
        content: merged.map((r) => r.content).join("\n"),
        sourceLinks: merged.flatMap((r) => r.sourceLinks ?? []),
        caption: "Abstract",
        bbox: {
          x1: Math.min(...merged.map((r) => r.bbox.x1)),
          y1: start.bbox.y1,
          x2: Math.max(...merged.map((r) => r.bbox.x2)),
          y2: last.bbox.y2,
        },
        lines: merged.flatMap((r) => r.lines),
      });
    }
    i = j;
  }
  return result;
}

// ── 2. Watermark / repeated header-footer detection ─────────

const PUBLISHER_NOTICE_PATTERNS = [
  /^Downloaded from\b/i,
  /^This article is protected by copyright\b/i,
  /^Authorized licensed use limited to\b/i,
  /^(?:Terms of Use|All rights reserved)[.\s]*$/i,
  /^Published by.*(?:Elsevier|Wiley|Springer|IEEE|ACM|Nature|Oxford|Cambridge)/i,
];

function normalizeForWatermark(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase().replace(/\d+/g, "#");
}

/** Only repeated text at physical page edges is a header/footer candidate. */
export function removeWatermarks(
  regions: ContentRegion[],
  pageCount: number,
  dimensions?: Map<number, PageDimensions>,
): ContentRegion[] {
  const edge = (line: TextLine, page: number): "top" | "bottom" | null => {
    const size = dimensions?.get(page);
    if (size == null || size.height <= 0) return null;
    if (line.bbox.y2 < size.height * 0.08) return "top";
    if (line.bbox.y1 > size.height * 0.92) return "bottom";
    return null;
  };
  const protectedLabels = new Set(["Footnote", "Caption", "Title", "Section-header", "Abstract"]);
  const repeated = new Map<string, Set<number>>();
  for (const region of regions) {
    if (region.type !== "text" || protectedLabels.has(region.layoutLabel)) continue;
    for (const line of region.lines) {
      const side = edge(line, region.pageNum);
      if (side == null || line.text.trim().length < 5) continue;
      const key = `${side}:${normalizeForWatermark(line.text)}`;
      const pages = repeated.get(key) ?? new Set<number>();
      pages.add(region.pageNum);
      repeated.set(key, pages);
    }
  }
  const threshold = Math.max(3, Math.ceil(pageCount * 0.15));
  return regions.flatMap((region) => {
    // Repeated table labels and footnotes carry evidence and are not watermarks.
    if (region.type !== "text" || protectedLabels.has(region.layoutLabel)) return [region];
    if (/^(?:Header|Footer|Page-header|Page-footer)$/i.test(region.layoutLabel)) return [];
    // A whole notice region is the evidence classifier's call; here only notice lines at the page edge are cut.
    if (region.lines.length === 0) return [region];
    const lines = region.lines.filter((line) => {
      const side = edge(line, region.pageNum);
      if (side == null) return true;
      if (/^\d{1,5}$/.test(line.text.trim())) return false;
      if (line.text.length < 280 && PUBLISHER_NOTICE_PATTERNS.some((p) => p.test(line.text.trim()))) return false;
      return (repeated.get(`${side}:${normalizeForWatermark(line.text)}`)?.size ?? 0) < threshold;
    });
    if (lines.length === 0) return [];
    return [lines.length === region.lines.length ? region : withTextLines(region, lines)];
  });
}

// ── 3. Duplicate region removal ─────────────────────────────

/**
 * Text read twice at one place on a page: the same text, or most of one region's text inside another's (a
 * caption also read as prose). The same text elsewhere on the page is not a duplicate: a paper title inside a
 * section heading ("膜分离技术在制药工业中的应用" in "3 膜分离技术在制药工业中的应用"), or one heading per
 * abstract on a page of conference abstracts ("Background", "Methods"), once headings were cut out of the
 * blocks they shared (12-05). Regions without a box (online OCR Markdown) are compared by text alone.
 */
function removeDuplicateRegions(regions: ContentRegion[]): ContentRegion[] {
  const hasBox = (r: ContentRegion) => r.bbox.x2 > r.bbox.x1 && r.bbox.y2 > r.bbox.y1;
  const samePlace = (a: ContentRegion, b: ContentRegion) =>
    !hasBox(a) || !hasBox(b) || bboxOverlapRatio(a.bbox, b.bbox) > 0;
  const byPage = new Map<number, Array<{ region: ContentRegion; index: number }>>();
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    if (r == null) continue;
    const arr = byPage.get(r.pageNum);
    if (arr != null) {
      arr.push({ region: r, index: i });
    } else {
      byPage.set(r.pageNum, [{ region: r, index: i }]);
    }
  }

  const toRemove = new Set<number>();

  for (const pageRegions of byPage.values()) {
    const seenContent = new Map<string, number[]>();
    for (const { region, index } of pageRegions) {
      if (region.type !== "text") continue;
      const key = region.content.trim();
      if (key.length < 5) continue;
      const seen = seenContent.get(key) ?? [];
      const existing = seen.find((idx) => {
        if (toRemove.has(idx)) return false;
        const candidate = regions[idx];
        return candidate != null && samePlace(candidate, region);
      });
      const existingRegion = existing != null ? regions[existing] : undefined;
      if (existing != null && existingRegion != null) {
        if (region.caption != null && existingRegion.caption == null) {
          toRemove.add(existing);
          seen.push(index);
        } else {
          toRemove.add(index);
        }
      } else {
        seen.push(index);
      }
      seenContent.set(key, seen);
    }

    const textRegions = pageRegions.filter(
      (p) => p.region.type === "text" && !toRemove.has(p.index) && p.region.content.length > 10,
    );
    for (let i = 0; i < textRegions.length; i++) {
      const a = textRegions[i];
      if (a == null || toRemove.has(a.index)) continue;
      for (let j = i + 1; j < textRegions.length; j++) {
        const b = textRegions[j];
        if (b == null || toRemove.has(b.index)) continue;
        const shorter = a.region.content.length <= b.region.content.length ? a : b;
        const longer = a.region.content.length > b.region.content.length ? a : b;
        if (
          longer.region.content.includes(shorter.region.content) &&
          shorter.region.content.length > longer.region.content.length * 0.5 &&
          samePlace(shorter.region, longer.region)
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
