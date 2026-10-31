/**
 * Layer 1 of a list-only passage's rationale: which of the run's retrieval concepts it mentions.
 * Each concept is a group of terms (every language searched); a concept is mentioned when any of
 * its terms occurs. Marking and "not mentioned" use one comparison, which ignores case, width and
 * compatibility forms (NFKC), the kind of dash, invisible break hints and how whitespace runs, so a
 * passage's "SURMOUNT‐1" (U+2010) is the planner's "SURMOUNT-1".
 */

export type ConceptGroups = readonly (readonly string[])[];

const DASHES = /[‐-―−⸺⸻]/gu;
/** Soft hyphen and zero-width characters: they render as nothing. */
const INVISIBLE = /[­​-‍⁠﻿]/u;

/** `text` compared form; `starts[i]` / `ends[i]` are where its i-th code unit's source character lies. */
interface Folded {
  text: string;
  starts: number[];
  ends: number[];
}

function fold(source: string): Folded {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const char of source) {
    const end = at + char.length;
    let out = INVISIBLE.test(char)
      ? ""
      : /\s/u.test(char)
        ? " "
        : char.normalize("NFKC").toLowerCase().replace(DASHES, "-");
    if (out === " " && (text.length === 0 || text.endsWith(" "))) out = "";
    for (let unit = 0; unit < out.length; unit++) {
      starts.push(at);
      ends.push(end);
    }
    text += out;
    at = end;
  }
  return { text, starts, ends };
}

/** Each distinct term in compared form, longest first so "boron neutron capture" wins over "boron". */
function foldedTerms(groups: ConceptGroups): string[] {
  const terms = new Set(groups.flat().map((term) => fold(term).text.trim()));
  terms.delete("");
  return [...terms].sort((a, b) => b.length - a.length);
}

/** `text` cut into runs, those that are a concept term marked. */
export function conceptRuns(text: string, groups: ConceptGroups): Array<{ text: string; term: boolean }> {
  const terms = foldedTerms(groups);
  if (terms.length === 0) return [{ text, term: false }];
  const folded = fold(text);
  const runs: Array<{ text: string; term: boolean }> = [];
  let last = 0;
  for (let at = 0; at < folded.text.length; ) {
    const term = terms.find((candidate) => folded.text.startsWith(candidate, at));
    if (term == null) {
      at++;
      continue;
    }
    // A character that folds to several (ﬁ → fi) is marked whole, and only once.
    const start = Math.max(folded.starts[at] ?? text.length, last);
    const end = folded.ends[at + term.length - 1] ?? text.length;
    if (end > start) {
      if (start > last) runs.push({ text: text.slice(last, start), term: false });
      runs.push({ text: text.slice(start, end), term: true });
      last = end;
    }
    at += term.length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), term: false });
  return runs;
}

/** The concepts `text` never mentions, each named by its first term. */
export function missingConcepts(text: string, groups: ConceptGroups): string[] {
  if (groups.length === 0) return [];
  const folded = fold(text).text;
  return groups.flatMap((group) =>
    group.length > 0 && !group.some((term) => folded.includes(fold(term).text.trim())) ? [group[0] ?? ""] : [],
  );
}
