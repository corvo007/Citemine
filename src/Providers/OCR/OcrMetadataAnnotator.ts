/**
 * Shared utilities for annotating markdownToRegions output with OCR metadata.
 * Used by PaddleOCR, GLM-OCR, and MinerU to assign pageNum and filter reference content.
 */

import type { ContentRegion } from "@/Types/Retrieval";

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
    if (pos >= 0) {
      boundaries.push({ page, pos });
    }
  }
  boundaries.sort((a, b) => a.pos - b.pos);
  return boundaries;
}

/**
 * Assign pageNum to each region based on where its content appears in the markdown
 * relative to page boundaries.
 */
function assignPageNumbers(
  regions: ContentRegion[],
  markdown: string,
  boundaries: Array<{ page: number; pos: number }>,
): void {
  if (boundaries.length === 0) return;
  for (const r of regions) {
    const snippet = prefix(r.content);
    if (snippet.length < 5) continue;
    const pos = markdown.indexOf(snippet);
    if (pos < 0) continue;
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    let page = boundaries[0]!.page;
    for (const b of boundaries) {
      if (b.pos <= pos) page = b.page;
      else break;
    }
    r.pageNum = page + 1;
  }
}

/**
 * Filter regions whose content matches any of the reference texts collected from metadata.
 * Uses prefix matching (first 50 chars) to handle slight formatting differences.
 */
function filterReferenceRegions(regions: ContentRegion[], referenceSnippets: Set<string>): ContentRegion[] {
  if (referenceSnippets.size === 0) return regions;
  return regions.filter((r) => {
    if (r.type !== "text") return true;
    return !referenceSnippets.has(prefix(r.content));
  });
}

/**
 * Combined annotation: assign page numbers + filter reference content.
 * All three online OCR providers call this after markdownToRegions.
 */
export function annotateWithMetadata(
  regions: ContentRegion[],
  markdown: string,
  anchors: Array<{ page: number; text: string }>,
  referenceSnippets: Set<string>,
): ContentRegion[] {
  const boundaries = buildPageBoundaries(markdown, anchors);
  assignPageNumbers(regions, markdown, boundaries);
  return filterReferenceRegions(regions, referenceSnippets);
}
