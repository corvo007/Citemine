/**
 * Shared utilities for annotating markdownToRegions output with OCR metadata.
 * Used by PaddleOCR, GLM-OCR, and MinerU to assign pageNum and drop the text they label as never evidence.
 */

import type { ContentRegion } from "@/Types/Retrieval";
import { dropMarkdownEscapes } from "@/Providers/OCR/MarkdownToRegions";

/** Consistent prefix extraction: trim first, then slice. */
function prefix(text: string, len = 50): string {
  return text.trim().slice(0, len);
}

/**
 * Build a page boundary map from text anchors.
 * Each anchor is the first substantial text from a page's metadata.
 * Returns sorted array of { page, pos } for lookup.
 */
function buildPageBoundaries(
  markdown: string,
  anchors: Array<{ page: number; text: string }>,
): Array<{ page: number; pos: number }> {
  const boundaries: Array<{ page: number; pos: number }> = [];
  for (const { page, text } of anchors) {
    const snippet = prefix(text);
    if (snippet.length < 10) continue;
    const pos = markdown.indexOf(snippet);
    if (pos >= 0 && markdown.indexOf(snippet, pos + 1) < 0) {
      boundaries.push({ page, pos });
    }
  }
  // Repeated/conflicting anchors for one physical page cannot define a boundary.
  const counts = new Map<number, number>();
  for (const boundary of boundaries) counts.set(boundary.page, (counts.get(boundary.page) ?? 0) + 1);
  const unique = boundaries.filter((boundary) => counts.get(boundary.page) === 1);
  unique.sort((a, b) => a.pos - b.pos);
  // A page-order inversion signals an incorrect anchor match. Do not fabricate a
  // monotonic page map from those positions.
  return unique.some((boundary, i) => i > 0 && boundary.page <= (unique[i - 1]?.page ?? -1)) ? [] : unique;
}

/**
 * Assign a physical page only when the complete region occurs once in the raw
 * Markdown and fits inside a reliable page interval. Missing page anchors leave
 * that interval unknown; a section spanning pages must not inherit its first page.
 */
function assignPageNumbers(
  regions: ContentRegion[],
  markdown: string,
  boundaries: Array<{ page: number; pos: number }>,
  pageCount?: number,
): void {
  for (const r of regions) {
    r.sourcePage = null;
    const text = r.content.trim();
    if (text.length < 5) continue;
    const pos = markdown.indexOf(text);
    if (pos < 0 || markdown.indexOf(text, pos + 1) >= 0) continue;
    const end = pos + text.length;
    const boundaryIndex = boundaries.findLastIndex((boundary) => boundary.pos <= pos);
    const boundary = boundaries[boundaryIndex];
    if (boundary == null) continue;
    const next = boundaries[boundaryIndex + 1];
    // The final interval needs the provider's actual page count. An absent final
    // anchor must not assign trailing pages to the last page that happened to match.
    const reliableEnd =
      next == null ? pageCount != null && boundary.page === pageCount - 1 : next.page === boundary.page + 1;
    if (!reliableEnd || end > (next?.pos ?? markdown.length)) continue;
    r.pageNum = boundary.page + 1;
    r.sourcePage = boundary.page + 1;
  }
}

/**
 * Drop the paragraphs the provider labelled as never evidence (reference entries, margin text, first-page
 * footnotes; LayoutLabels): its own label is surer than a guess from the text (user, 11-10). Matched per paragraph
 * by the first 50 characters, with Markdown escapes dropped as in the regions, so a reference list after a
 * conclusion with no heading of its own goes and the conclusion stays.
 */
function dropLabelledText(regions: ContentRegion[], nonEvidenceTexts: Set<string>): ContentRegion[] {
  if (nonEvidenceTexts.size === 0) return regions;
  const labelled = new Set([...nonEvidenceTexts].map((text) => prefix(dropMarkdownEscapes(text))));
  return regions.flatMap((r) => {
    if (r.type !== "text") return [r];
    const paragraphs = r.content.split(/\n{2,}/);
    const kept = paragraphs.filter((p) => !labelled.has(prefix(p)));
    if (kept.length === paragraphs.length) return [r];
    const content = kept.join("\n\n").trim();
    return content.length === 0 ? [] : [{ ...r, content }];
  });
}

/**
 * Combined annotation: assign page numbers + drop text labelled as never evidence.
 * All three online OCR providers call this after markdownToRegions.
 */
export function annotateWithMetadata(
  regions: ContentRegion[],
  markdown: string,
  anchors: Array<{ page: number; text: string }>,
  nonEvidenceTexts: Set<string>,
  pageCount?: number,
): ContentRegion[] {
  // Regions hold the Markdown's text without its escapes; pages and regions are found in that text.
  const text = dropMarkdownEscapes(markdown);
  const boundaries = buildPageBoundaries(text, anchors);
  assignPageNumbers(regions, text, boundaries, pageCount);
  return dropLabelledText(regions, nonEvidenceTexts);
}
