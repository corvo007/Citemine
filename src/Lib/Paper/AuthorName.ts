const TRAILING_INITIALS = /^(?:\p{Lu}\.?-?){1,3}$/u;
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

/**
 * Extract an author's family name from a stored name.
 * Handles "Given Family" ("Eun Chul Cho"), "Family Initials" ("Cho EC", "Wang L.", "Cho E C"),
 * "Family, Given" ("Cho, Eun Chul"), and nobiliary particles ("Anna van der Berg").
 * Imported by the frontend as well, so it imports nothing.
 */
export function familyName(author: string): string {
  const trimmed = author.trim().replace(/\s+/gu, " ");
  if (trimmed.length === 0) return "";
  const comma = trimmed.indexOf(",");
  if (comma >= 0) {
    return trimmed
      .slice(0, comma)
      .trim()
      .replace(/[^\p{L}\p{N}'\- ]/gu, "")
      .trim();
  }
  const words = trimmed.split(" ").filter((word) => word.length > 0);
  if (words.length <= 1) {
    return (words[0] ?? "").replace(/[^\p{L}\p{N}'-]/gu, "");
  }
  // PubMed style: "Cho EC", "Wang L.", "Cho E-C", or space-separated initials "Cho E C".
  let end = words.length;
  while (end > 1 && TRAILING_INITIALS.test(words[end - 1] ?? "")) {
    end--;
  }
  if (end < words.length) {
    return words
      .slice(0, end)
      .join(" ")
      .replace(/[^\p{L}\p{N}'\- ]/gu, "")
      .trim();
  }
  // "Given [particles] Family": include leading nobiliary particles (e.g. "van der Berg").
  let start = words.length - 1;
  while (start > 1 && PARTICLES.has((words[start - 1] ?? "").toLowerCase())) {
    start--;
  }
  return words
    .slice(start)
    .join(" ")
    .replace(/[^\p{L}\p{N}'\- ]/gu, "")
    .trim();
}

/**
 * Normalized lowercase family name key for cross-source identity matching and deduplication.
 * NFKC-normalized, lowercased, and stripped of punctuation/spaces.
 */
export function normalizedFamilyName(author: string): string {
  return familyName(author)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}
