import type { NativeBlockLine, NativeTextLine } from "@citemine/docext";
import type { ContentRegion } from "@/Types/Retrieval";

const SUPERSCRIPT = new Map([..."0123456789+-=()−"].map((c, i) => [c, [..."⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾⁻"][i] ?? c]));
const SUBSCRIPT = new Map([..."0123456789+-=()−"].map((c, i) => [c, [..."₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎₋"][i] ?? c]));

/**
 * Preserve simple numerical scripts using the PDF baseline and font size.
 * Complex formula layout remains untouched; missing glyphs need an OCR provider.
 */
export function preserveNumericScripts<T extends NativeTextLine | NativeBlockLine>(line: T): T {
  if (line.writingMode !== 0 || line.chars.length === 0) return line;
  if (line.chars.map((c) => c.text).join("") !== line.text) return line;
  const { x: dx, y: dy } = line.direction;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 0.9) return line;
  const frequencies = new Map<number, number>();
  for (const c of line.chars) {
    if (c.text.trim().length === 0 || !Number.isFinite(c.size) || c.size <= 0) continue;
    const size = Math.round(c.size * 4) / 4;
    frequencies.set(size, (frequencies.get(size) ?? 0) + 1);
  }
  const bodySize = [...frequencies].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
  if (bodySize == null) return line;
  const baseline = (c: (typeof line.chars)[number]) => (-dy * c.originX + dx * c.originY) / length;
  const bases = line.chars
    .filter((c) => c.size >= bodySize * 0.9 && c.text.trim().length > 0)
    .map(baseline)
    .sort((a, b) => a - b);
  const origin = bases[Math.floor(bases.length / 2)];
  if (origin == null) return line;
  const chars = line.chars.map((c) => {
    const offset = baseline(c) - origin;
    if (
      c.size > bodySize * 0.85 ||
      c.size < bodySize * 0.45 ||
      Math.abs(offset) < bodySize * (offset < 0 ? 0.15 : 0.05) ||
      Math.abs(offset) > bodySize * 0.8
    )
      return c;
    const mapping = offset < 0 ? SUPERSCRIPT : SUBSCRIPT;
    if (![...c.text].every((ch) => mapping.has(ch))) return c;
    return { ...c, text: [...c.text].map((ch) => mapping.get(ch)).join("") };
  });
  return { ...line, chars, text: chars.map((c) => c.text).join("") };
}

const isControl = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;
  return (code < 32 && ch !== "\t" && ch !== "\n" && ch !== "\r") || (code >= 127 && code <= 159);
};

/**
 * Control code points are never document text: fonts map bullets and ornaments to them.
 * Drop them from both the characters and the line text so geometry and text stay aligned.
 */
export function stripControlGlyphs<T extends NativeTextLine | NativeBlockLine>(line: T): T {
  if (![...line.text].some(isControl)) return line;
  const chars = line.chars
    .map((c) => ({ ...c, text: [...c.text].filter((ch) => !isControl(ch)).join("") }))
    .filter((c) => c.text.length > 0);
  return { ...line, chars, text: [...line.text].filter((ch) => !isControl(ch)).join("") };
}

/** U+FFFD marks a glyph the PDF gives no character for; it stays in the text and is counted. */
export function countUnrecognizedGlyphs(lines: NativeTextLine[]): number {
  return lines.reduce((sum, line) => sum + [...line.text].filter((ch) => ch === "\uFFFD").length, 0);
}

/**
 * Keep regions with unmapped glyphs and mark them, rather than discarding the paper: the text
 * around the glyph is intact, but a missing character can be a minus sign or a marker.
 */
export function flagUnrecognizedGlyphs<T extends ContentRegion>(regions: T[]): T[] {
  return regions.map((region) => {
    const count = [...region.content].filter((ch) => ch === "\uFFFD").length;
    if (count === 0) return region;
    const note = `${count} unrecognized character${count === 1 ? "" : "s"} (U+FFFD): the PDF maps no text to these glyphs; a missing character may be a minus sign or marker`;
    return {
      ...region,
      extractionIssue:
        region.extractionIssue != null
          ? { ...region.extractionIssue, detail: `${region.extractionIssue.detail}; ${note}` }
          : { kind: "unrecognized_glyphs" as const, detail: note },
    };
  });
}
