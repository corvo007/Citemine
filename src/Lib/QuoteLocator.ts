/**
 * Finds a span a model copied from a passage. Models drop the stored sub/superscript markup
 * (`^(10)B` → `10B` or `10 B`, `<sup>`), change spacing and case, so both sides are folded before
 * matching (whitespace dropped: a span is long enough that its characters in order still pin it);
 * what comes back is the passage's own text for that span, never the model's copy.
 */

const SUPERSCRIPTS: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁺": "+",
  "⁻": "-",
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
};

const SCRIPT_TAG = /^<\/?su[bp]>/iu;
const SCRIPT_GROUP = /^[_^]\(([^()]*)\)/u;

interface Folded {
  text: string;
  /** For each folded character, the original range it stands for. */
  from: number[];
  to: number[];
}

/** Lower case, no whitespace, sub/superscript markup reduced to its content. */
function fold(source: string): Folded {
  const folded: Folded = { text: "", from: [], to: [] };
  // Per UTF-16 unit, so the ranges stay aligned when lower-casing changes a character's length.
  const push = (chars: string, from: number, to: number) => {
    for (const unit of chars.split("")) {
      folded.text += unit;
      folded.from.push(from);
      folded.to.push(to);
    }
  };
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i, i + 64);
    const tag = SCRIPT_TAG.exec(rest);
    if (tag != null) {
      i += tag[0].length;
      continue;
    }
    const group = SCRIPT_GROUP.exec(rest);
    if (group != null) {
      // A character of the group stands for the whole group, so a span never cuts `^(10)` apart.
      push((group[1] ?? "").replace(/\s/gu, "").toLowerCase(), i, i + group[0].length);
      i += group[0].length;
      continue;
    }
    const char = source[i] ?? "";
    if (!/\s/u.test(char)) push((SUPERSCRIPTS[char] ?? char).toLowerCase(), i, i + 1);
    i++;
  }
  return folded;
}

/** The passage's text for `quote` and where it sits, or null when the passage does not contain it. */
export function locateQuote(quote: string, passage: string): { text: string; start: number; end: number } | null {
  const needle = fold(quote).text;
  if (needle.length === 0) return null;
  const haystack = fold(passage);
  const at = haystack.text.indexOf(needle);
  if (at < 0) return null;
  const start = haystack.from[at] ?? 0;
  const end = haystack.to[at + needle.length - 1] ?? passage.length;
  return { text: passage.slice(start, end), start, end };
}

/** Whether `quote` says nothing beyond `title` (a span copied from the passage's heading). */
export function withinTitle(quote: string, title: string | null): boolean {
  const needle = fold(quote).text;
  return title != null && needle.length > 0 && fold(title).text.includes(needle);
}

const TABLE_ROW = /^\s*\|/u;
const SEPARATOR_ROW = /^\s*\|?\s*:?-{3,}/u;

function lineAt(lines: readonly string[], offset: number): number {
  let lineStart = 0;
  for (const [index, line] of lines.entries()) {
    if (offset < lineStart + line.length + 1) return index;
    lineStart += line.length + 1;
  }
  return lines.length - 1;
}

/**
 * For a span inside a Markdown table's data rows, those whole rows (a lone cell means nothing on
 * its own) and the table's header row. Null when the span is not in a data row (prose, or the header).
 */
export function tableRowsAt(passage: string, start: number, end: number): { rows: string; header: string } | null {
  const lines = passage.split("\n");
  const row = lineAt(lines, start);
  if (!TABLE_ROW.test(lines[row] ?? "") || SEPARATOR_ROW.test(lines[row] ?? "")) return null;
  let first = row;
  while (first > 0 && TABLE_ROW.test(lines[first - 1] ?? "")) first--;
  if (row === first) return null;
  let last = Math.max(row, lineAt(lines, Math.max(start, end - 1)));
  while (last > row && !TABLE_ROW.test(lines[last] ?? "")) last--;
  return {
    rows: lines
      .slice(row, last + 1)
      .join("\n")
      .trim(),
    header: (lines[first] ?? "").trim(),
  };
}
