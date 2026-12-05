import type { NativeBBox, NativeBlockLine, NativeTextLine } from "@citemine/docext";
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

const COMBINING = new Map([
  ["¨", "̈"],
  ["´", "́"],
  ["`", "̀"],
  ["ˆ", "̂"],
  ["˜", "̃"],
  ["¸", "̧"],
  ["˚", "̊"],
  ["ˇ", "̌"],
  ["˘", "̆"],
  ["˙", "̇"],
  ["˝", "̋"],
]);
// A dotless letter carries the accent in place of its dot: "ı" + "´" is "í".
const DOTTED = new Map([
  ["ı", "i"],
  ["ȷ", "j"],
]);

/**
 * TeX and some typesetters draw an accent as a glyph of its own over the letter, so the text reads
 * "Stro¨m" or "Garc´ıa". Merge each spacing accent into the letter it sits over (Ström, García),
 * whichever side the PDF put it on; a ring over no letter is a degree sign ("37 ˚C"). The accent's
 * advance can make text extraction see a word gap ("Bu¨ lthoff"); a space whose neighbours touch
 * goes with the accent.
 */
export function composeSpacingAccents<T extends NativeTextLine | NativeBlockLine>(line: T): T {
  if (!line.chars.some((c) => COMBINING.has(c.text))) return line;
  if (line.writingMode !== 0 || Math.abs(line.direction.y) > 0.1) return line;
  if (line.chars.map((c) => c.text).join("") !== line.text) return line;
  const chars = line.chars.map((c) => ({ ...c }));
  const merged = new Set<number>();
  const centre = (c: (typeof chars)[number]) => c.x + c.w / 2;
  const at = (k: number) => chars.slice(k, k + 1)[0];
  chars.forEach((accent, i) => {
    const mark = COMBINING.get(accent.text);
    if (mark == null) return;
    const nearest = [i - 1, i + 1]
      .filter((k) => !merged.has(k))
      .flatMap((k) => chars.slice(k, k + 1).map((c) => ({ k, c, off: Math.abs(centre(accent) - centre(c)) })))
      .filter(({ c, off }) => /^\p{L}$/u.test(c.text) && off <= c.w * 0.6)
      .sort((a, b) => a.off - b.off)[0];
    if (nearest == null) {
      if (accent.text === "˚") accent.text = "°";
      return;
    }
    const { k: j, c: base } = nearest;
    const composed = ((DOTTED.get(base.text) ?? base.text) + mark).normalize("NFC");
    if ([...composed].length !== 1) return;
    base.text = composed;
    merged.add(i);
    const space = j < i ? i + 1 : i - 1;
    const beyond = at(j < i ? i + 2 : i - 2);
    const gap = beyond == null ? Infinity : j < i ? beyond.x - (base.x + base.w) : base.x - (beyond.x + beyond.w);
    if (at(space)?.text === " " && gap < base.size * 0.15) merged.add(space);
  });
  const kept = chars.filter((_, i) => !merged.has(i));
  return { ...line, chars: kept, text: kept.map((c) => c.text).join("") };
}

const isControl = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;
  return (code < 32 && ch !== "\t" && ch !== "\n" && ch !== "\r") || (code >= 127 && code <= 159);
};
const windows1252 = new TextDecoder("windows-1252");
// U+0080–U+009F from a Windows-1252 font read as Latin-1 is that encoding's punctuation: en dash
// at 0x96, right quote at 0x92 (checked against PMC JATS text). Code points it leaves undefined stay controls.
const decodeControl = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x80 && code <= 0x9f ? windows1252.decode(Uint8Array.of(code)) : ch;
};
const repairText = (text: string) =>
  [...text]
    .map(decodeControl)
    .filter((ch) => !isControl(ch))
    .join("");

/**
 * Control code points are never document text. Those a Windows-1252 font put in the C1 range are
 * its punctuation (U+0096 is "–"); the rest are bullets and ornaments fonts map to controls and are
 * dropped, from both the characters and the line text so geometry and text stay aligned.
 */
export function repairControlGlyphs<T extends NativeTextLine | NativeBlockLine>(line: T): T {
  if (![...line.text].some(isControl)) return line;
  const chars = line.chars.map((c) => ({ ...c, text: repairText(c.text) })).filter((c) => c.text.length > 0);
  return { ...line, chars, text: repairText(line.text) };
}

const FULLWIDTH_ALNUM = /[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/gu;
/** A fullwidth hyphen, point or slash between two ASCII letters or digits: "ＧＣ－ＭＳ", "１２．３１", "１０．１１９３７／ｂｆｙｙ". */
const FULLWIDTH_JOINER = /(?<=[A-Za-z0-9])[\uff0d\uff0e\uff0f](?=[A-Za-z0-9])/gu;
const toAscii = (ch: string) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
const narrowText = (text: string) => text.replace(FULLWIDTH_ALNUM, toAscii).replace(FULLWIDTH_JOINER, toAscii);

/**
 * Latin letters and digits set in fullwidth forms are those letters and digits: Chinese journals set a paper's
 * Latin text so ("ＧＣ－ＭＳ", "１２．３１"), and full-text search indexes "ＧＣ" as a word of its own, so a search
 * for GC never reaches it (12-05: 11 of 36 CNKI papers, 4,954 such characters in one). A fullwidth hyphen, point
 * or slash between two of them joins them as in ASCII ("GC-MS", "12.31", a DOI). Chinese punctuation (，（）：；％)
 * and the ideographic space stay as typeset. One character for one, so characters and line text stay aligned.
 */
export function narrowFullwidthAlphanumerics<T extends NativeTextLine | NativeBlockLine>(line: T): T {
  const text = narrowText(line.text);
  if (text === line.text) return line;
  const narrowed = narrowText(line.chars.map((c) => c.text).join(""));
  let offset = 0;
  const chars = line.chars.map((c) => {
    const narrow = narrowed.slice(offset, offset + c.text.length);
    offset += c.text.length;
    return narrow === c.text ? c : { ...c, text: narrow };
  });
  return { ...line, chars, text };
}

const RINGS = new Set(["◦", "∘", "○"]);

/**
 * TeX and Word documents set the degree sign as a raised ring operator or circle ("37 ◦C", "90◦",
 * "37○C" in MnSymbol; PMC JATS reads each as °). A ring
 * after a number, or before C or F standing alone, is a degree sign; a ring between other terms
 * ("f ∘ g") stays an operator.
 */
export function restoreDegreeSigns<T extends NativeTextLine | NativeBlockLine>(line: T): T {
  if (!line.chars.some((c) => RINGS.has(c.text))) return line;
  if (line.chars.map((c) => c.text).join("") !== line.text) return line;
  const texts = line.chars.map((c) => c.text);
  const neighbour = (i: number, step: number) => {
    for (let k = i + step; k >= 0 && k < texts.length; k += step) if (texts[k] !== " ") return k;
    return -1;
  };
  const chars = line.chars.map((c, i) => {
    if (!RINGS.has(c.text)) return c;
    const before = texts[neighbour(i, -1)] ?? "";
    const after = neighbour(i, 1);
    const unit = /^[CF]$/.test(texts[after] ?? "") && !/^\p{L}$/u.test(texts[after + 1] ?? "");
    return /^[\d)\]]$/u.test(before) || unit ? { ...c, text: "°" } : c;
  });
  return { ...line, chars, text: chars.map((c) => c.text).join("") };
}

/**
 * Readable characters, words, and words holding an unmapped glyph (U+FFFD: the PDF gives no character).
 * Damage is counted by word: a run of unmapped glyphs (dot leaders, a rule drawn in a symbol font) is
 * one damaged word, not hundreds of damaged characters.
 */
export function measureTextLayer(lines: ReadonlyArray<{ text: string }>): {
  readable: number;
  words: number;
  damagedWords: number;
} {
  let readable = 0;
  let words = 0;
  let damagedWords = 0;
  for (const line of lines) {
    for (const word of line.text.split(/\s+/)) {
      if (word.length === 0) continue;
      words++;
      if (word.includes("\uFFFD")) damagedWords++;
      for (const ch of word) if (ch !== "\uFFFD") readable++;
    }
  }
  return { readable, words, damagedWords };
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

/**
 * Mark regions holding characters from a symbol font that no glyph table knows: such a font puts
 * symbols at letter and digit positions, so "5" in the text may be "=" on the page.
 */
export function flagSuspectGlyphs<T extends ContentRegion>(regions: T[], suspects: Map<number, NativeBBox[]>): T[] {
  return regions.map((region) => {
    const boxes = suspects.get(region.pageNum) ?? [];
    const count = boxes.filter((b) => {
      const x = (b.x1 + b.x2) / 2,
        y = (b.y1 + b.y2) / 2;
      return x >= region.bbox.x1 && x <= region.bbox.x2 && y >= region.bbox.y1 && y <= region.bbox.y2;
    }).length;
    if (count === 0) return region;
    const note = `${count} character${count === 1 ? "" : "s"} from a symbol font with no reliable text mapping: a digit or letter here may stand for another symbol (≥, ×, ±, μ)`;
    return {
      ...region,
      extractionIssue:
        region.extractionIssue != null
          ? { ...region.extractionIssue, detail: `${region.extractionIssue.detail}; ${note}` }
          : { kind: "unrecognized_glyphs" as const, detail: note },
    };
  });
}
