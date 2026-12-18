/**
 * Citation id hygiene for LLM-generated answers.
 *
 * LLMs cannot reliably copy long opaque ids (e.g. `ctx-85bc79281831`) verbatim — they flip or drop a
 * character, producing a citation that maps to nothing. Quick-search answers avoid this by showing the
 * LLM short per-answer tags (`E1`, `E2`, …) instead, then translating them back here. Whatever still
 * fails to map is dropped: a broken citation is worse than none, and silently "correcting" it to a
 * near-miss id risks mis-attribution.
 */

import { stripFencedCode } from "@/Lib/Report/MarkdownCode";

/** Canonical DR citation namespaces. `fda-` is reserved here so Phase 2 does not require another
 *  regex migration across the report pipeline. */
export const CANONICAL_CITATION_ID_SOURCE = "(?:(?:ctx|meta|fda|db)-[A-Za-z0-9-]+|nct-NCT\\d{8})";

/** Matches an atomic or compressed short tag in ASCII or full-width brackets: `[E1]`, `［E1］`, `[E1, E2]`, `［E1，E2］`. */
export const SHORT_TAG_BRACKET_SOURCE =
  "[［\\[][ \\t]*E\\d+(?:[ \\t]*(?:,|，|;|；|、|and|与|及)[ \\t]*E\\d+)*[ \\t]*[］\\]]";

export function hasShortCitationTag(text: string): boolean {
  return new RegExp(SHORT_TAG_BRACKET_SOURCE, "u").test(stripFencedCode(text));
}

export function hasCitationTag(text: string): boolean {
  const prose = stripFencedCode(text);
  return (
    new RegExp(SHORT_TAG_BRACKET_SOURCE, "u").test(prose) ||
    canonicalCitationRegex().test(normalizeCitationBrackets(prose))
  );
}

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

/**
 * A short tag the model wrote as a word ("E3 states …", "E1 与 E2") as the citation it stands for.
 * A tag that also occurs as a word where the model read it (estradiol "E2", an "E3 ligase" in the
 * evidence or question) stays as written: there it may be the subject's own name.
 */
export function bracketBareShortTags(text: string, shortToCanonical: Map<string, string>, promptText: string): string {
  const read = promptText.replace(/id="E\d+"|\[E\d+\]/g, "");
  // One bracket around a list ("[E1, E2, E18]") cites each tag in it.
  const listed = text.replace(/\[(E\d+(?:\s*[,，;；]\s*E\d+)+)\]/g, (_whole, list: string) =>
    list
      .split(/\s*[,，;；]\s*/)
      .map((tag) => `[${tag}]`)
      .join(""),
  );
  return listed.replace(/(?<![A-Za-z0-9[\-/_.])(E\d+)(?![A-Za-z0-9\]\-_])/g, (whole, tag: string) => {
    if (!shortToCanonical.has(tag)) return whole;
    return new RegExp(`(?<![A-Za-z0-9])${tag}(?![A-Za-z0-9])`).test(read) ? whole : `[${tag}]`;
  });
}

/** Strip canonical / short citations that don't map to a known evidence id. */
export function dropUnmappedCitations(text: string, validIds: Set<string>): string {
  const citationRegex = new RegExp(`\\[(${CANONICAL_CITATION_ID_SOURCE}|E\\d+)\\]`, "g");
  return text.replace(citationRegex, (whole, id: string) => (validIds.has(id) ? whole : ""));
}
