/**
 * An author name as the works table stores it — mostly "Given Family" ("Tim Heise"), some PubMed style
 * ("Barth RF") or "Family, Given" — split for the formats that keep the two apart: RIS, BibTeX and
 * Zotero creators. A group author or a single word is all family name, with no given name.
 */

export interface PersonName {
  family: string;
  given: string;
}

const INITIALS = /^(?:\p{Lu}\.?-?){1,3}$/u;
const PARTICLES = new Set([
  "van",
  "von",
  "der",
  "den",
  "de",
  "del",
  "della",
  "da",
  "di",
  "du",
  "la",
  "le",
  "dos",
  "ter",
]);
const GROUP = /\b(investigators|group|consortium|collaborat\w*|committee|network|society|study)\b/iu;

export function splitPersonName(name: string): PersonName {
  const text = name.trim().replace(/\s+/gu, " ");
  if (GROUP.test(text)) return { family: text, given: "" };
  const comma = text.indexOf(",");
  if (comma >= 0) return { family: text.slice(0, comma).trim(), given: text.slice(comma + 1).trim() };
  const tokens = text.split(" ");
  const last = tokens.at(-1) ?? "";
  if (tokens.length === 1) return { family: text, given: "" };
  // PubMed style: "Barth RF", "Wang L."
  if (INITIALS.test(last)) return { family: tokens.slice(0, -1).join(" "), given: last };
  let start = tokens.length - 1;
  while (start > 1 && PARTICLES.has((tokens[start - 1] ?? "").toLowerCase())) start--;
  return { family: tokens.slice(start).join(" "), given: tokens.slice(0, start).join(" ") };
}
