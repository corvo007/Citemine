/**
 * Citation id hygiene for LLM-generated answers.
 *
 * LLMs cannot reliably copy long opaque ids (e.g. `ctx-85bc79281831`) verbatim — they flip or drop a
 * character, producing a citation that maps to nothing. Quick-search answers avoid this by showing the
 * LLM short per-answer tags (`E1`, `E2`, …) instead, then translating them back here. Whatever still
 * fails to map is dropped: a broken citation is worse than none, and silently "correcting" it to a
 * near-miss id risks mis-attribution.
 */

/** Replace per-answer short tags like `[E7]` with their canonical `ctx-…`/`meta-…` id. */
export function remapShortCitations(text: string, shortToCanonical: Map<string, string>): string {
  return text.replace(/\[(E\d+)\]/g, (whole, short: string) => {
    const canonical = shortToCanonical.get(short);
    return canonical !== undefined ? `[${canonical}]` : whole;
  });
}

/** Strip `[ctx-…]`/`[meta-…]`/`[E…]` citations that don't map to a known evidence id. */
export function dropUnmappedCitations(text: string, validIds: Set<string>): string {
  return text.replace(/\[((?:ctx|meta)-[A-Za-z0-9-]+|E\d+)\]/g, (whole, id: string) => (validIds.has(id) ? whole : ""));
}
