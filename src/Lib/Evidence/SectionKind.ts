/**
 * Which standard part of a paper a heading names, from the heading text alone. One set of patterns for the
 * training scripts (scripts/discourse-passages.ts kindOfHeading) and for the section shown beside a passage.
 */
import type { SectionKind } from "@/Types/Retrieval";

const SECTION_KIND_PATTERNS: Array<[SectionKind, RegExp]> = [
  ["abstract", /^(abstract|summary)\b/i],
  ["intro", /\b(introduction|background)\b/i],
  [
    "methods",
    /\b(methods?|materials|experimental|procedures?|participants|study design|data collection|statistical)\b/i,
  ],
  ["results", /\b(results?|findings)\b/i],
  ["disc", /\b(discussion|conclusions?|limitations?|future|outlook|perspectives?|implications)\b/i],
  [
    "back",
    /\b(acknowledge?ments?|funding|conflicts?|competing|author contributions?|data availability|ethic|declarations?|references|supplementary)\b/i,
  ],
];

/** The outermost heading on a path (top-level section first) that names a standard part, and where it is. */
export function headingKind(path: readonly string[]): { kind: SectionKind; index: number } | null {
  for (const [index, segment] of path.entries()) {
    const text = segment.replace(/^(?:\d+(?:\.\d+)*|[IVX]+)[.)]?\s+/u, "");
    for (const [kind, pattern] of SECTION_KIND_PATTERNS) if (pattern.test(text)) return { kind, index };
  }
  return null;
}

/**
 * The part a passage belongs to when one of the sections around it names it ("Results" above "Cell
 * viability"). Null when only the passage's own heading does, since that heading is already shown, and when
 * no heading on the path names a part (a review's topical sections).
 */
export function enclosingSectionKind(path: readonly string[]): SectionKind | null {
  const hit = headingKind(path);
  return hit != null && hit.index < path.length - 1 ? hit.kind : null;
}
