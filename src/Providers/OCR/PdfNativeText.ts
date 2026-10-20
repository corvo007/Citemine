import type { NativeBlockLine, NativeTextLine } from "@citemine/docext";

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

/** Inspect every page and line, so dense prose cannot dilute a broken formula. */
export function assertUsableNativeText(lines: NativeTextLine[], pageNum: number): number {
  let damaged = 0;
  let total = 0;
  for (const line of lines) {
    const text = [...line.text];
    const replacements = text.filter((c) => c === "\uFFFD").length;
    const controls = text.filter((c) => {
      const code = c.codePointAt(0) ?? 0;
      return (code < 32 && c !== "\t" && c !== "\n" && c !== "\r") || (code >= 127 && code <= 159);
    }).length;
    total += text.length;
    damaged += replacements;
    if (controls > 0 || (replacements >= 2 && replacements / Math.max(1, text.length) >= 0.05)) {
      throw new Error(
        `OCR_API_REQUIRED: PDF page ${pageNum} contains a damaged text region ` +
          `(${replacements} U+FFFD, ${controls} non-whitespace control glyphs in ${text.length} characters ` +
          `at ${line.x.toFixed(1)},${line.y.toFixed(1)}).`,
      );
    }
  }
  if (damaged > 0 && damaged / Math.max(1, total) > 0.02) {
    throw new Error(`OCR_API_REQUIRED: PDF page ${pageNum} contains ${damaged}/${total} U+FFFD glyphs.`);
  }
  return damaged;
}
