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
