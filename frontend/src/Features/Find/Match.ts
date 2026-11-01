import type { Nodes } from "hast";
import { markdownToTree } from "@/Features/Export/Render";

/**
 * Between two blocks of text. Not whitespace and never typed, so no match crosses it: like the
 * browser's own find, a match stays inside one paragraph, list item or cell.
 */
export const BLOCK_BREAK = "\u0000";

const BLOCK_TAGS = [
  "address",
  "article",
  "aside",
  "blockquote",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
];
const BLOCK_SELECTOR = BLOCK_TAGS.join(",");
const BLOCK_SET = new Set(BLOCK_TAGS);
/** Rendered text that is not the page's prose: diagrams, code the browser runs, explicit opt-outs. */
const SKIPPED = "svg, script, style, [data-find-skip]";

/**
 * Text as find compares it, with where each of its characters came from: `from[i]` and `to[i]`
 * bound the source character folded unit `i` belongs to. Null when the fold kept every position, or
 * when only the text was asked for.
 */
interface Folded {
  text: string;
  from: number[] | null;
  to: number[] | null;
}

const ASCII_OR_NOT = /[\u0000-\u007f]+|[^\u0000-\u007f]+/gu;
const pieces = new Map<string, string>();

/** Lowered and spaced; final sigma as sigma, so lowering a whole text and one character at a time agree. */
function lowerSpaced(text: string): string {
  return text.replace(/\s/gu, " ").toLowerCase().replace(/ς/gu, "σ");
}

/** One character folded: its compatibility form (NFKC: ¹⁰ → 10, ₄ → 4, Ｂ → B, ﬁ → fi), lowered and spaced. */
function foldChar(char: string): string {
  let piece = pieces.get(char);
  if (piece == null) {
    piece = lowerSpaced(char.normalize("NFKC"));
    pieces.set(char, piece);
  }
  return piece;
}

/** Character by character, so a folded offset maps back to the source; `mapped` false when only the text is needed. */
function fold(text: string, mapped: boolean): Folded {
  const simple = lowerSpaced(text);
  if (simple.length === text.length && text.normalize("NFKC") === text) return { text: simple, from: null, to: null };
  let out = "";
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const part of text.match(ASCII_OR_NOT) ?? []) {
    if (part.charCodeAt(0) < 0x80) {
      // ASCII folds one to one.
      out += lowerSpaced(part);
      if (mapped) {
        for (let index = at; index < at + part.length; index++) {
          from.push(index);
          to.push(index + 1);
        }
      }
      at += part.length;
      continue;
    }
    for (const char of part) {
      const piece = foldChar(char);
      out += piece;
      if (mapped) {
        for (let unit = 0; unit < piece.length; unit++) {
          from.push(at);
          to.push(at + char.length);
        }
      }
      at += char.length;
    }
  }
  return { text: out, from: mapped ? from : null, to: mapped ? to : null };
}

/**
 * Case- and compatibility-insensitive, every whitespace a space: "10B" finds ¹⁰B, "B4C" finds B₄C and
 * "BPA" finds ＢＰＡ, as the browser's own find does.
 */
export function foldText(text: string): string {
  return fold(text, false).text;
}

export function normalizeQuery(query: string): string {
  return foldText(query.replace(/\s+/gu, " ").trim());
}

/** Start offsets of the non-overlapping occurrences of an already folded query. */
export function occurrences(folded: string, query: string): number[] {
  const starts: number[] = [];
  if (query.length === 0) return starts;
  for (let at = folded.indexOf(query); at >= 0; at = folded.indexOf(query, at + query.length)) starts.push(at);
  return starts;
}

/** Text pieces that render as separate blocks (list items, paragraphs), joined so no match spans two. */
export function blocks(...pieces: ReadonlyArray<string | null | undefined>): string {
  return pieces.filter((piece): piece is string => piece != null && piece.length > 0).join(BLOCK_BREAK);
}

const markdownCache = new Map<string, string>();

/** A Markdown text as its rendered words, blocks kept apart; cached, since notes are searched per keystroke. */
export function markdownPlainText(markdown: string): string {
  const cached = markdownCache.get(markdown);
  if (cached != null) return cached;
  const text = hastText(markdownToTree(markdown));
  if (markdownCache.size > 500) markdownCache.clear();
  markdownCache.set(markdown, text);
  return text;
}

function hastText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (!("children" in node)) return "";
  const inner = node.children.map((child) => hastText(child)).join("");
  return node.type === "element" && BLOCK_SET.has(node.tagName) ? `${BLOCK_BREAK}${inner}${BLOCK_BREAK}` : inner;
}

interface TextRun {
  node: Text;
  start: number;
  folded: Folded;
}

/** The rendered text under `root`, folded, with where each text node begins in it. */
function renderedText(root: Element): { text: string; runs: TextRun[] } {
  const runs: TextRun[] = [];
  let text = "";
  let block: Element | null = null;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!(node instanceof Text) || parent == null || parent.closest(SKIPPED) != null || node.data.length === 0)
      continue;
    const nodeBlock = parent.closest(BLOCK_SELECTOR) ?? root;
    if (block != null && nodeBlock !== block) text += BLOCK_BREAK;
    block = nodeBlock;
    const folded = fold(node.data, true);
    runs.push({ node, start: text.length, folded });
    text += folded.text;
  }
  return { text, runs };
}

/** How many times the folded query occurs in what `root` renders. */
export function renderedCount(root: Element, query: string): number {
  return occurrences(renderedText(root).text, query).length;
}

/**
 * Each occurrence of the folded query in what `root` renders, as a DOM range (it may span several
 * text nodes) over the source characters: a match on "10b" covers the "¹⁰B" the page shows.
 */
export function renderedRanges(root: Element, query: string): Range[] {
  const { text, runs } = renderedText(root);
  const locate = (offset: number, end: boolean): { node: Text; offset: number } | null => {
    // The last run starting at or before the offset; an end offset may sit at its run's very end.
    let low = 0;
    let high = runs.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const run = runs[mid];
      if (run != null && (end ? run.start < offset : run.start <= offset)) low = mid;
      else high = mid - 1;
    }
    const run = runs[low];
    if (run == null) return null;
    const local = offset - run.start;
    const { from, to } = run.folded;
    // A start maps to where its source character begins, an end to where the last matched one ends.
    const source = end ? (to == null ? local : to[local - 1]) : from == null ? local : from[local];
    return { node: run.node, offset: source ?? run.node.data.length };
  };
  return occurrences(text, query).flatMap((start) => {
    const from = locate(start, false);
    const to = locate(start + query.length, true);
    if (from == null || to == null) return [];
    const range = root.ownerDocument.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return [range];
  });
}
