/**
 * Citation id hygiene for LLM-generated answers.
 *
 * LLMs cannot reliably copy long opaque ids (e.g. `ctx-85bc79281831`) verbatim — they flip or drop a
 * character, producing a citation that maps to nothing. Quick-search answers avoid this by showing the
 * LLM short per-answer tags (`E1`, `E2`, …) instead, then translating them back here. Whatever still
 * fails to map is dropped: a broken citation is worse than none, and silently "correcting" it to a
 * near-miss id risks mis-attribution.
 */

/** Canonical DR citation namespaces. `fda-` is reserved here so Phase 2 does not require another
 *  regex migration across the report pipeline. */
export const CANONICAL_CITATION_ID_SOURCE = "(?:(?:ctx|meta|fda|db)-[A-Za-z0-9-]+|nct-NCT\\d{8})";

export function canonicalCitationRegex(flags = "g"): RegExp {
  return new RegExp(`\\[(${CANONICAL_CITATION_ID_SOURCE})\\]`, flags);
}

export function extractCanonicalCitationIds(text: string): string[] {
  return [...text.matchAll(canonicalCitationRegex())].map((match) => match[1] ?? "").filter((id) => id.length > 0);
}

// Chinese prose often brackets a citation in full width: ［E2］, ［ctx-…］, ［2］.
const bracketed = (token: string) => new RegExp(`[［\\[](${token})[］\\]]`, "gu");
const TAG_CITATION = bracketed(`${CANONICAL_CITATION_ID_SOURCE}|E\\d+`);
const TAG_OR_NUMBERED_CITATION = bracketed(`${CANONICAL_CITATION_ID_SOURCE}|E\\d+|\\d+`);

/**
 * Full-width bracketed citations as the ASCII-bracketed ones every pipeline reads. A bare number is a
 * citation only where the model cites by number (`numbered`: a Deep Research thread cites the
 * report's own [n]); elsewhere ［3］ stays text.
 */
export function normalizeCitationBrackets(text: string, options: { numbered?: boolean } = {}): string {
  return text.replace(options.numbered === true ? TAG_OR_NUMBERED_CITATION : TAG_CITATION, "[$1]");
}

/** Replace per-answer short tags like `[E7]` with their canonical evidence id, full-width ones too. */
export function remapShortCitations(text: string, shortToCanonical: Map<string, string>): string {
  return normalizeCitationBrackets(text).replace(/\[(E\d+)\]/g, (whole, short: string) => {
    const canonical = shortToCanonical.get(short);
    return canonical !== undefined ? `[${canonical}]` : whole;
  });
}

/** Strip canonical / short citations that don't map to a known evidence id. */
export function dropUnmappedCitations(text: string, validIds: Set<string>): string {
  const citationRegex = new RegExp(`\\[(${CANONICAL_CITATION_ID_SOURCE}|E\\d+)\\]`, "g");
  return text.replace(citationRegex, (whole, id: string) => (validIds.has(id) ? whole : ""));
}
