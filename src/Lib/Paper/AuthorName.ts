/**
 * An author's family name from a stored name. Most are "Given Family" ("Stephen J. Greene"); some
 * sources write "Family Initials" ("Krishnamurthy A", "Smith JD"), where the last word is initials.
 * Imported by the frontend as well, so it imports nothing.
 */
export function familyName(author: string): string {
  const words = author
    .trim()
    .split(/\s+/u)
    .filter((word) => word.length > 0);
  const last = words.at(-1) ?? "";
  const initialsLast = words.length > 1 && /^(?:\p{Lu}\.?){1,3}$/u.test(last);
  return (initialsLast ? (words[0] ?? "") : last).replace(/[^\p{L}\p{N}'-]/gu, "");
}
