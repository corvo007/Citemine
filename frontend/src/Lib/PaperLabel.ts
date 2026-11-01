/**
 * Short human labels for papers ("Molica 2025", "Molica et al. (2025)"). Citation chips and evidence
 * cards use these instead of bare rank numbers so a reader can recognise a source at a glance, the
 * way a review article cites.
 */
export function surnameOf(author: string): string {
  const trimmed = author.trim();
  if (trimmed.length === 0) return "";
  // "Lastname, Firstname" (CrossRef/PubMed style)
  const comma = trimmed.indexOf(",");
  if (comma > 0) return trimmed.slice(0, comma).trim();
  // CJK names are written surname-first with no separator; keep the whole name.
  if (/[㐀-鿿]/u.test(trimmed)) return trimmed;
  const tokens = trimmed.split(/\s+/u);
  const last = tokens[tokens.length - 1] ?? trimmed;
  // PubMed writes "Barth RF": surname first, initials last. Initials are not a surname.
  if (tokens.length > 1 && /^(?:[A-Z]\.?){1,3}$/u.test(last)) return tokens.slice(0, -1).join(" ");
  return last;
}

/** A year a label can print: a paper's metadata carries 0, not null, when its year is unknown. */
function knownYear(year: number | null | undefined): number | null {
  return year != null && year > 0 ? year : null;
}

/** "Molica 2025" — compact label for inline citation chips. Falls back when no author is known. */
export function paperChipLabel(
  authors: readonly string[] | null | undefined,
  year: number | null | undefined,
  fallback: string,
): string {
  const first = authors?.[0];
  const surname = first != null ? surnameOf(first) : "";
  if (surname.length === 0) return fallback;
  const known = knownYear(year);
  return known != null ? `${surname} ${known}` : surname;
}

/** "Molica et al. (2025)" — author line for cards and inspectors. */
export function authorYearLine(
  authors: readonly string[] | null | undefined,
  year: number | null | undefined,
  unknownAuthor: string,
): string {
  const first = authors?.[0];
  const surname = first != null ? surnameOf(first) : "";
  const names = surname.length === 0 ? unknownAuthor : (authors?.length ?? 0) > 1 ? `${surname} et al.` : surname;
  const known = knownYear(year);
  return known != null ? `${names} (${known})` : names;
}

/**
 * One-line preview of a chunk summary. Table chunks store the markdown table itself, so pipes and
 * separator rows are collapsed into a readable cell list ("Agent · T/B ratio · …").
 */
export function previewText(summary: string, objectType: string | undefined): string {
  if (objectType !== "table" || !summary.includes("|")) return summary;
  return summary
    .split(/\r?\n/u)
    .filter((line) => !/^\s*\|?\s*:?-{3,}/u.test(line))
    .map((line) =>
      line
        .split("|")
        .map((cell) => cell.trim())
        .filter((cell) => cell.length > 0 && !/^:?-{3,}:?$/u.test(cell))
        .join(" · "),
    )
    .filter((line) => line.length > 0)
    .join("  ")
    .replace(/\s+/gu, " ")
    .trim();
}
