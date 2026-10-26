/** Longer than this is not a title (twelve English words fit): the model restated or answered the question. */
const MAX_TITLE_CHARS = 100;

const WRAPPING_QUOTES: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
  ["「", "」"],
  ["『", "』"],
  ["《", "》"],
];

/**
 * The title a model wrote for a run, as it is stored: its first line without a Markdown heading
 * mark, a "Title:" label, wrapping quotes or final punctuation. Null when nothing usable is left.
 */
export function normalizeRunTitle(raw: string): string | null {
  const line = raw
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (line == null) return null;
  let title = line
    .replace(/^#+\s*/u, "")
    .replace(/^\*\*(.*)\*\*$/u, "$1")
    .replace(/^(?:title|标题)\s*[:：]\s*/iu, "")
    .trim();
  for (const [open, close] of WRAPPING_QUOTES) {
    if (title.length > 1 && title.startsWith(open) && title.endsWith(close)) title = title.slice(1, -1).trim();
  }
  title = title
    .replace(/[。．.!！]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (title.length === 0 || [...title].length > MAX_TITLE_CHARS) return null;
  return title;
}
