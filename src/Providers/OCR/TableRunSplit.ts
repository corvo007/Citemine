/** Splitting one native text run into the runs that belong to separate table cells. */
import type { NativeTextLine } from "@citemine/docext";

export const hasInk = (char: NativeTextLine["chars"][number]) => char.text.trim().length > 0;

/** A sub-run keeps the source line's identity; its box is the ink of the given characters. */
export function runFromChars(line: NativeTextLine, chars: NativeTextLine["chars"]): NativeTextLine | null {
  const ink = chars.filter(hasInk);
  if (ink.length === 0) return null;
  const x = Math.min(...ink.map((c) => c.x)),
    y = Math.min(...ink.map((c) => c.y));
  return {
    ...line,
    x,
    y,
    w: Math.max(...ink.map((c) => c.x + c.w)) - x,
    h: Math.max(...ink.map((c) => c.y + c.h)) - y,
    chars,
    text: chars.map((c) => c.text).join(""),
  };
}

/**
 * Split a run whose words straddle a column edge, only at a word space where the edge falls
 * between the preceding and following ink. An edge through a word is still a reconstruction issue.
 */
export function splitAtColumnEdge(line: NativeTextLine, edge: number, zoom: number): NativeTextLine[] | null {
  const chars = line.chars;
  if (chars.map((c) => c.text).join("") !== line.text) return null;
  const center = (c: NativeTextLine["chars"][number]) => (c.x + c.w / 2) * zoom;
  for (let k = 1; k < chars.length - 1; k++) {
    const ch = chars[k];
    if (ch == null || hasInk(ch)) continue;
    const before = chars.slice(0, k).filter(hasInk);
    const after = chars.slice(k + 1).filter(hasInk);
    if (!before.length || !after.length) continue;
    if (Math.max(...before.map(center)) <= edge && Math.min(...after.map(center)) >= edge) {
      const left = runFromChars(line, chars.slice(0, k));
      const right = runFromChars(line, chars.slice(k + 1));
      return left != null && right != null ? [left, right] : null;
    }
  }
  return null;
}

const BARE_NUMBER = /^[-−+]?\d+(?:[.,]\d+)?%?$/u;

/**
 * Bare numbers set close together come out of the PDF as one run ("21.1 27.3 22.9"). When every word
 * is a bare number and each sits in its own column, the run is that many cells, not a heading that
 * spans them. Words, labels and value ± error pairs never split here.
 */
export function splitNumbersAcrossColumns(
  line: NativeTextLine,
  columnAt: (x: number) => number,
  zoom: number,
): NativeTextLine[] | null {
  if (line.chars.length === 0 || line.chars.map((c) => c.text).join("") !== line.text) return null;
  let currentWord: NativeTextLine["chars"] = [];
  const words: NativeTextLine["chars"][] = [currentWord];
  for (const char of line.chars) {
    if (hasInk(char)) currentWord.push(char);
    else if (currentWord.length > 0) {
      currentWord = [];
      words.push(currentWord);
    }
  }
  const filled = words.filter((word) => word.length > 0);
  if (filled.length < 2 || !filled.every((word) => BARE_NUMBER.test(word.map((c) => c.text).join("")))) return null;
  const columns = filled.map((word) =>
    columnAt(((Math.min(...word.map((c) => c.x)) + Math.max(...word.map((c) => c.x + c.w))) / 2) * zoom),
  );
  if (columns.some((column, i) => column < 0 || (i > 0 && column <= (columns[i - 1] ?? -1)))) return null;
  const runs = filled.flatMap((word) => runFromChars(line, word) ?? []);
  return runs.length === filled.length ? runs : null;
}
