/**
 * Citation id hygiene for LLM-generated answers.
 *
 * LLMs cannot reliably copy long opaque ids (e.g. `ctx-85bc79281831`) verbatim — they flip or drop a
 * character, producing a citation that maps to nothing. Quick-search answers avoid this by showing the
 * LLM short per-answer tags (`E1`, `E2`, …) instead, then translating them back here. Whatever still
 * fails to map is dropped: a broken citation is worse than none, and silently "correcting" it to a
 * near-miss id risks mis-attribution.
 */

/**
 * Section-scoped stable short-tag assignment for DR citations.
 *
 * LLMs mistype long opaque ids (`ctx-85bc79281831`) — a flipped/dropped char yields a citation that
 * maps to nothing and gets stripped. DR sections therefore cite short `[E#]` tags that we remap back
 * to canonical ids. Unlike quick-search's per-call numbering, a DR section makes many evidence calls,
 * so a tag must stay stable across the whole section: the same objectId always maps to the same `[E#]`.
 * Use one instance per section (reset = new instance).
 * See docs/plans/2026-07-20-domain-database-integration-design.md §3.6.
 */
export class ShortTagRegistry {
  private readonly toTag = new Map<string, string>();
  private counter = 0;

  /** Stable short tag for a canonical id within this section — assigned on first sight, reused after. */
  tagFor(canonicalId: string): string {
    const existing = this.toTag.get(canonicalId);
    if (existing != null) return existing;
    const tag = `E${++this.counter}`;
    this.toTag.set(canonicalId, tag);
    return tag;
  }

  /** Inverse map (tag → canonical id) to feed `remapShortCitations`. */
  toCanonicalMap(): Map<string, string> {
    const inverse = new Map<string, string>();
    for (const [canonicalId, tag] of this.toTag) inverse.set(tag, canonicalId);
    return inverse;
  }

  /** Number of distinct evidence items tagged so far. */
  get size(): number {
    return this.toTag.size;
  }
}

/** Canonical DR citation namespaces. `fda-` is reserved here so Phase 2 does not require another
 *  regex migration across the report pipeline. */
export const CANONICAL_CITATION_ID_SOURCE = "(?:(?:ctx|meta|fda|db)-[A-Za-z0-9-]+|nct-NCT\\d{8})";

export function canonicalCitationRegex(flags = "g"): RegExp {
  return new RegExp(`\\[(${CANONICAL_CITATION_ID_SOURCE})\\]`, flags);
}

export function extractCanonicalCitationIds(text: string): string[] {
  return [...text.matchAll(canonicalCitationRegex())].map((match) => match[1] ?? "").filter((id) => id.length > 0);
}

/** Replace per-answer short tags like `[E7]` with their canonical evidence id. */
export function remapShortCitations(text: string, shortToCanonical: Map<string, string>): string {
  return text.replace(/\[(E\d+)\]/g, (whole, short: string) => {
    const canonical = shortToCanonical.get(short);
    return canonical !== undefined ? `[${canonical}]` : whole;
  });
}

/** Strip canonical / short citations that don't map to a known evidence id. */
export function dropUnmappedCitations(text: string, validIds: Set<string>): string {
  const citationRegex = new RegExp(`\\[(${CANONICAL_CITATION_ID_SOURCE}|E\\d+)\\]`, "g");
  return text.replace(citationRegex, (whole, id: string) => (validIds.has(id) ? whole : ""));
}
