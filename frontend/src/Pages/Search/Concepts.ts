/**
 * Layer 1 of a list-only passage's rationale: which of the run's retrieval concepts it mentions.
 * Each concept is a group of terms (every language searched); a concept is mentioned when any of
 * its terms occurs, ignoring case.
 */

export type ConceptGroups = readonly (readonly string[])[];

function termPattern(groups: ConceptGroups): RegExp | null {
  const terms = [...new Set(groups.flat().map((term) => term.trim()).filter((term) => term.length > 0))];
  if (terms.length === 0) return null;
  // Longest first, so "boron neutron capture" wins over "boron" at the same place.
  terms.sort((a, b) => b.length - a.length);
  return new RegExp(terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|"), "giu");
}

/** `text` cut into runs, those that are a concept term marked. */
export function conceptRuns(text: string, groups: ConceptGroups): Array<{ text: string; term: boolean }> {
  const pattern = termPattern(groups);
  if (pattern == null) return [{ text, term: false }];
  const runs: Array<{ text: string; term: boolean }> = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) runs.push({ text: text.slice(last, match.index), term: false });
    runs.push({ text: match[0], term: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), term: false });
  return runs;
}

/** The concepts `text` never mentions, each named by its first term. */
export function missingConcepts(text: string, groups: ConceptGroups): string[] {
  const folded = text.toLowerCase();
  return groups.flatMap((group) =>
    group.length > 0 && !group.some((term) => folded.includes(term.trim().toLowerCase())) ? [group[0] ?? ""] : [],
  );
}
