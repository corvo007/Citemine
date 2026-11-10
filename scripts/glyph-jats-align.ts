/**
 * Ground truth for PDF glyphs from the article's JATS XML: the JATS text is the same article
 * typed by the publisher, so where a PDF line lines up with it, the JATS character at a glyph's
 * position is what the glyph shows. Used by scripts/glyph-jats.ts.
 *
 * Both texts are folded (compatibility-decomposed, accents and case dropped, dashes and quotes
 * unified) and whitespace is removed. A line is placed by 8-character runs that occur once in the
 * article, aligned within that window by edit distance, and read between exact matches: a block
 * of differing characters bounded by agreeing text on both sides pairs a PDF character with the
 * JATS characters in the same place.
 */
import { XMLParser } from "fast-xml-parser";

/** Stands for content JATS has no text for (graphics, TeX source); it never matches. */
const OPAQUE = "\u0001";
// Elements whose text is not what the page shows, or not shown at all.
const OPAQUE_ELEMENTS = new Set([
  "tex-math",
  "graphic",
  "inline-graphic",
  "media",
  "mml:annotation",
  "mml:annotation-xml",
]);
const DASHES = /[‐-―−⁃﹘﹣－]/g;
const SINGLE_QUOTES = /[‘’‚‛′`´ʹ]/g;
const DOUBLE_QUOTES = /[“”„‟″]/g;
// Lookalikes typesetters pick between freely; telling them apart is typography, not decoding.
const TILDES = /[∼˜〜～]/g;
const DOTS = /[⋅∙]/g;
const LEFT_ANGLES = /[〈〈]/g;
const RIGHT_ANGLES = /[〉〉]/g;

type XmlNode = Record<string, unknown>;
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: true,
  trimValues: false,
  parseTagValue: false,
  // Every standard entity counts toward the library's cap on entity bombs; long JATS has thousands.
  processEntities: { enabled: true, maxTotalExpansions: 1_000_000 },
  htmlEntities: true,
});

const tagOf = (node: XmlNode) => Object.keys(node).find((key) => key !== ":@");
const childrenOf = (node: XmlNode, tag: string): XmlNode[] => {
  const children = node[tag];
  return Array.isArray(children) ? children.filter((c): c is XmlNode => typeof c === "object" && c != null) : [];
};

/** Where a JATS character sits: bit flags. */
export const IN_REFERENCES = 1;
/** A person's name, or a citation in the text (author–year citations are names too). */
export const IN_NAME = 2;
const NAME_ELEMENTS = new Set(["name", "string-name", "surname", "given-names", "xref"]);

/** JATS text with, for each character (code point), the IN_* flags of the elements around it. */
export interface JatsText {
  text: string;
  scopes: number[];
}

/** The article's text in reading order, with OPAQUE where JATS carries no visible text. */
export function jatsText(xml: string): JatsText {
  const parts: string[] = [];
  const scopes: number[] = [];
  const push = (part: string, scope: number) => {
    parts.push(part);
    for (const _ of part) scopes.push(scope);
  };
  const walk = (nodes: XmlNode[], outer: number) => {
    for (const node of nodes) {
      const tag = tagOf(node);
      if (tag == null || tag.startsWith("?") || tag === "#comment") continue;
      if (tag === "#text") {
        push(String(node[tag]), outer);
        continue;
      }
      if (OPAQUE_ELEMENTS.has(tag)) {
        push(OPAQUE, outer);
        continue;
      }
      const scope = outer | (tag === "ref-list" ? IN_REFERENCES : 0) | (NAME_ELEMENTS.has(tag) ? IN_NAME : 0);
      const children = childrenOf(node, tag);
      if (tag === "alternatives") {
        // One rendering of the same content: the first with text (MathML, a table), else none.
        const shown = children.find((child) => {
          const childTag = tagOf(child);
          return childTag != null && !OPAQUE_ELEMENTS.has(childTag) && childTag !== "#text";
        });
        if (shown == null) push(OPAQUE, scope);
        else walk([shown], scope);
        continue;
      }
      walk(children, scope);
      push(" ", scope);
    }
  };
  walk(parser.parse(xml) as XmlNode[], 0);
  return { text: parts.join(""), scopes };
}

const windows1252 = new TextDecoder("windows-1252");

/**
 * Folded form of one character for matching: may be empty (spaces, accents) or several characters.
 * Repairs extraction makes after this alignment's input count as made: C1 code points decode as
 * Windows-1252 and a ring operator reads as a degree sign (PdfNativeText).
 */
export function fold(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  return (
    (code >= 0x80 && code <= 0x9f ? windows1252.decode(Uint8Array.of(code)) : ch)
      // Circled letters decompose to plain ones; the copyright and registered signs do not.
      .replace(/[ⓒⒸ]/g, "©")
      .replace(/Ⓡ/g, "®")
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      // Before lowercasing, which would turn Δ into δ.
      .replace(/∆/g, "Δ")
      .toLowerCase()
      .replace(DASHES, "-")
      .replace(SINGLE_QUOTES, "'")
      .replace(DOUBLE_QUOTES, '"')
      .replace(TILDES, "~")
      .replace(DOTS, "·")
      .replace(/≦/g, "≤")
      .replace(/≧/g, "≥")
      .replace(LEFT_ANGLES, "⟨")
      .replace(RIGHT_ANGLES, "⟩")
      .replace(/∗/g, "*")
      .replace(/[∕⁄]/g, "/")
      .replace(/ɛ/g, "ε")
      .replace(/●/g, "•")
      .replace(/⩾/g, "≥")
      .replace(/⩽/g, "≤")
      .replace(/∣/g, "|")
      .replace(/∶/g, ":")
      .replace(/▪/g, "■")
      .replace(/∅/g, "ø")
      .replace(/[◦∘○]/g, "°")
      // A dotless i or j under a separately drawn accent is the plain letter (composed later).
      .replace(/ı/g, "i")
      .replace(/ȷ/g, "j")
      .replace(/[\s\p{Cf}]/gu, "")
  );
}

/** Folded text with, for each folded character, the index of the source character it came from. */
interface Skeleton {
  text: string;
  source: number[];
}

function skeleton(chars: readonly string[]): Skeleton {
  let text = "";
  const source: number[] = [];
  chars.forEach((ch, index) => {
    for (const f of fold(ch)) {
      text += f;
      source.push(index);
    }
  });
  return { text, source };
}

const ANCHOR = 8;
const MAX_LINE = 600; // longer "lines" are table rows run together; too costly to align

export interface Article {
  raw: string[];
  folded: Skeleton;
  /** 8-character runs occurring once → position. */
  unique: Map<string, number>;
  /** IN_* flags per raw character. */
  scopes: number[];
}

export function indexArticle({ text, scopes }: JatsText): Article {
  const raw = [...text];
  const folded = skeleton(raw);
  const seen = new Map<string, number>();
  for (let i = 0; i + ANCHOR <= folded.text.length; i++) {
    const gram = folded.text.slice(i, i + ANCHOR);
    if (gram.includes(OPAQUE)) continue;
    seen.set(gram, seen.has(gram) ? -1 : i);
  }
  const unique = new Map([...seen].filter(([, at]) => at >= 0));
  return { raw, folded, unique, scopes };
}

/** What JATS has where a PDF character is: `truth` "" when JATS has nothing there. */
export interface Reading {
  index: number; // position in the line's characters
  truth: string;
  agrees: boolean; // folded forms equal
  /**
   * Where JATS has nothing (truth ""): the combining marks of the JATS letter next to it, when that
   * letter is the PDF's neighbouring character with an accent, i.e. the PDF draws the accent apart
   * (´ e where JATS has é).
   */
  mark?: string;
}

/**
 * Read the JATS characters at the positions `wanted` (indexes into `chars`) of one PDF line.
 * Positions the alignment cannot pair reliably are left out. With `scopeOf`, also the IN_* flags of
 * the JATS text each wanted position falls in (the nearest JATS character it is aligned with), for
 * every wanted position of a line that could be placed, read or not.
 */
export function readLine(
  article: Article,
  chars: readonly string[],
  wanted: ReadonlySet<number>,
  scopeOf?: Map<number, number>,
): Reading[] {
  const line = skeleton(chars);
  const m = line.text.length;
  if (m < ANCHOR || m > MAX_LINE) return [];
  // Place the line by its unique runs; the most common offset wins.
  const offsets = new Map<number, number>();
  for (let j = 0; j + ANCHOR <= m; j++) {
    const at = article.unique.get(line.text.slice(j, j + ANCHOR));
    if (at != null) offsets.set(at - j, (offsets.get(at - j) ?? 0) + 1);
  }
  if (offsets.size === 0) return [];
  const offset = [...offsets].sort((a, b) => b[1] - a[1])[0]![0];
  const pad = 10 + Math.floor(m / 5);
  const from = Math.max(0, offset - pad);
  const window = article.folded.text.slice(from, Math.min(article.folded.text.length, offset + m + pad));
  const pairs = align(line.text, window);
  const rawAt = (p: Pair) => article.folded.source[from + p.t]!;

  // Anchors: exact matches in runs of two or more. Blocks: the pairs between two anchors.
  const exact = pairs.map((p) => p.s >= 0 && p.t >= 0 && line.text[p.s] === window[p.t]);
  const anchor = exact.map((e, k) => e && (exact[k - 1] === true || exact[k + 1] === true));
  const blockOf = new Array<number>(pairs.length).fill(-1);
  const blocks: Pair[][] = [];
  for (let k = 0; k < pairs.length; k++) {
    if (anchor[k]) continue;
    const start = k;
    while (k + 1 < pairs.length && !anchor[k + 1]) k++;
    if (start === 0 || k === pairs.length - 1) continue; // unbounded on one side
    for (let b = start; b <= k; b++) blockOf[b] = blocks.length;
    blocks.push(pairs.slice(start, k + 1));
  }

  // Where each line character's folded characters ended up.
  const placed = new Map<number, number[]>();
  pairs.forEach((p, k) => {
    if (p.s < 0) return;
    const index = line.source[p.s]!;
    placed.set(index, [...(placed.get(index) ?? []), k]);
  });
  if (scopeOf != null)
    for (const index of wanted) {
      const k = placed.get(index)?.[0];
      if (k == null) continue;
      for (let d = 0; d < pairs.length; d++) {
        const near = [k - d, k + d].find((j) => pairs[j] != null && pairs[j]!.t >= 0);
        if (near == null) continue;
        scopeOf.set(index, article.scopes[rawAt(pairs[near]!)]!);
        break;
      }
    }
  const readings: Reading[] = [];
  const readBlocks = new Set<number>();
  for (const index of wanted) {
    const at = placed.get(index);
    if (at == null) continue;
    if (at.every((k) => anchor[k])) {
      const truth = [...new Set(at.map((k) => rawAt(pairs[k]!)))].map((i) => article.raw[i]!).join("");
      readings.push({ index, truth, agrees: true });
      continue;
    }
    const block = blockOf[at[0]!]!;
    if (block >= 0 && at.every((k) => blockOf[k] === block) && !readBlocks.has(block)) {
      readBlocks.add(block);
      readings.push(...readBlock(article, line, chars, blocks[block]!, rawAt, wanted));
    }
  }
  const markNextTo = (index: number) => {
    for (const neighbour of [index + 1, index - 1]) {
      const at = placed.get(neighbour);
      if (at == null || !at.every((k) => anchor[k])) continue;
      const letter = article.raw[rawAt(pairs[at[0]!]!)]!;
      const marks = letter.normalize("NFD").replace(/\P{M}/gu, "");
      if (marks !== "" && fold(chars[neighbour]!) === fold(letter)) return marks;
    }
    return undefined;
  };
  for (const reading of readings) if (reading.truth === "") reading.mark = markNextTo(reading.index);
  return readings;
}

// A block pairs PDF characters with JATS characters: one PDF character against whatever JATS has
// there (up to three characters), or equal counts in order. A character only partly inside the
// block, or JATS content without text, makes the block unreadable.
function readBlock(
  article: Article,
  line: Skeleton,
  chars: readonly string[],
  block: Pair[],
  rawAt: (p: Pair) => number,
  wanted: ReadonlySet<number>,
): Reading[] {
  const inBlock = block.filter((p) => p.s >= 0).map((p) => p.s);
  const sources = [...new Set(inBlock.map((s) => line.source[s]!))];
  if (sources.some((index) => line.source.some((src, s) => src === index && !inBlock.includes(s)))) return [];
  const truths = [...new Set(block.filter((p) => p.t >= 0).map(rawAt))].map((i) => article.raw[i]!);
  if (sources.length === 0 || truths.includes(OPAQUE)) return [];
  const reading = (index: number, truth: string): Reading => ({
    index,
    truth,
    agrees: fold(chars[index]!) === fold(truth),
  });
  if (sources.length === 1)
    return wanted.has(sources[0]!) && truths.length <= 3 ? [reading(sources[0]!, truths.join(""))] : [];
  if (sources.length !== truths.length) return [];
  return sources.flatMap((index, i) => (wanted.has(index) ? [reading(index, truths[i]!)] : []));
}

interface Pair {
  s: number; // index in the line skeleton, or -1 for a JATS character the line lacks
  t: number; // index in the window, or -1 for a line character JATS lacks
}

/** Edit-distance alignment of `s` inside `t` (free leading and trailing text in `t`). */
function align(s: string, t: string): Pair[] {
  const m = s.length,
    n = t.length;
  const cost = new Uint16Array((m + 1) * (n + 1));
  const at = (i: number, j: number) => i * (n + 1) + j;
  for (let i = 1; i <= m; i++) cost[at(i, 0)] = i;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) {
      const diagonal = cost[at(i - 1, j - 1)]! + (s[i - 1] === t[j - 1] ? 0 : 1);
      cost[at(i, j)] = Math.min(diagonal, cost[at(i - 1, j)]! + 1, cost[at(i, j - 1)]! + 1);
    }
  let j = 0;
  for (let c = 1; c <= n; c++) if (cost[at(m, c)]! < cost[at(m, j)]!) j = c;
  const pairs: Pair[] = [];
  let i = m;
  while (i > 0 && j > 0) {
    const here = cost[at(i, j)]!;
    if (here === cost[at(i - 1, j - 1)]! + (s[i - 1] === t[j - 1] ? 0 : 1)) pairs.push({ s: --i, t: --j });
    else if (here === cost[at(i - 1, j)]! + 1) pairs.push({ s: --i, t: -1 });
    else pairs.push({ s: -1, t: --j });
  }
  while (i > 0) pairs.push({ s: --i, t: -1 });
  return pairs.reverse();
}
