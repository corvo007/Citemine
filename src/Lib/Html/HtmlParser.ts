/**
 * HTML parsing utilities backed by linkedom.
 * Replaces regex-based HTML manipulation across the codebase (CLAUDE.md lesson #31).
 */

import { parseHTML } from "linkedom";

/** Publisher equation alt text sometimes contains a complete TeX document. */
export function readableTex(input: string): string {
  const begin = input.indexOf("\\begin{document}");
  const end = input.lastIndexOf("\\end{document}");
  const expression = begin >= 0 && end > begin ? input.slice(begin + "\\begin{document}".length, end) : input;
  return expression.replace(/\s+/g, " ").trim();
}

/** Use the publisher's character description; never infer a glyph from SVG path coordinates. */
export function readablePrivateCharacter(description: string): string {
  if (/^double bond(?:, length as m-dash)?$/i.test(description.trim())) return "=";
  return description.trim().length > 0 ? `[symbol: ${description.trim()}]` : "[unresolved symbol]";
}

/** Plain labels must retain explicit scientific levels before an anchor or formatting tag is removed. */
export function readableInlineText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  const children = [...node.childNodes];
  if (node.nodeType !== 1) return children.map(readableInlineText).join("");
  const element = node as Element;
  const tag = element.localName.split(":").at(-1) ?? "";
  if (["script", "style", "template"].includes(tag)) return "";
  const rendered = children.map(readableInlineText);
  const text = rendered.join("");
  const atoms = children.flatMap((child, index) => (child.nodeType === 1 ? [rendered[index] ?? ""] : []));
  if (tag === "sup" || tag === "sub") return `${tag === "sup" ? "^" : "_"}(${text})`;
  if (tag === "msup" || tag === "msub") return `${atoms[0] ?? ""}${tag === "msup" ? "^" : "_"}(${atoms[1] ?? ""})`;
  if (tag === "msubsup") return `${atoms[0] ?? ""}_(${atoms[1] ?? ""})^(${atoms[2] ?? ""})`;
  if (tag === "mfrac") return `(${atoms[0] ?? ""})/(${atoms[1] ?? ""})`;
  if (tag === "msqrt") return `sqrt(${text})`;
  if (tag === "mfenced")
    return `${element.getAttribute("open") ?? "("}${atoms.join(element.getAttribute("separators") ?? ",")}${element.getAttribute("close") ?? ")"}`;
  if (tag === "annotation" || tag === "annotation-xml") return "";
  if (tag === "tex-math") return readableTex(text);
  if (tag === "img") return readableTex(element.getAttribute("alt") ?? "");
  if (tag === "svg")
    return (
      element.getAttribute("aria-label") ?? element.querySelector("title, desc")?.textContent ?? "[unresolved graphic]"
    );
  if (tag === "private-char")
    return readablePrivateCharacter(element.getAttribute("description") ?? element.getAttribute("name") ?? "");
  if (["br", "p", "div", "li", "dt", "dd", "tr", "td", "th"].includes(tag)) return ` ${text} `;
  return text;
}

/** Extract plain text from HTML, stripping all tags and decoding all entities. */
export function htmlToText(html: string): string {
  const { document } = parseHTML(html);
  let text = "";
  for (const node of document.childNodes) {
    text += node.textContent ?? "";
  }
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Known lowercase HTML, MathML/SVG root, and JATS element names that may appear as inline markup
 * inside Markdown, OCR output, or publisher abstracts. Restricting recognition to lowercase known
 * names (plus lowercase namespace-prefixed names such as `jats:p`) keeps biomedical comparisons
 * like `<LLOQ`, `<LOD`, `<IC50`, and `<HR` literal instead of parsing them as HTML tags.
 */
const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const FOREIGN_HTML_TAGS = new Set(["svg", "math"]);

const KNOWN_MARKUP_TAGS = new Set([
  ...VOID_HTML_TAGS,
  ...FOREIGN_HTML_TAGS,
  // Inline HTML phrasing & presentational
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "big",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "font",
  "i",
  "ins",
  "kbd",
  "mark",
  "nobr",
  "q",
  "rb",
  "rp",
  "rt",
  "rtc",
  "ruby",
  "s",
  "samp",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "time",
  "tt",
  "u",
  "var",
  // Block, sectioning, list, table & media HTML
  "address",
  "article",
  "aside",
  "audio",
  "blockquote",
  "caption",
  "center",
  "colgroup",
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
  "hgroup",
  "iframe",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "picture",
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
  "video",
  // Special elements handled by readableInlineText
  "annotation",
  "annotation-xml",
  "private-char",
  "script",
  "style",
  "template",
  "tex-math",
  // Unprefixed JATS tags found in Europe PMC / publisher abstracts
  "bold",
  "boxed-text",
  "break",
  "disp-formula",
  "disp-quote",
  "ext-link",
  "inline-formula",
  "italic",
  "label",
  "list",
  "list-item",
  "monospace",
  "named-content",
  "roman",
  "sans-serif",
  "sc",
  "sec",
  "styled-content",
  "title",
  "underline",
  "uri",
  "xref",
]);

const TAG_ATTR = String.raw`\s+[a-zA-Z_:][\w:.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>` + "`" + `]+))?`;
const CANDIDATE_TAG_RE = new RegExp(
  String.raw`<(\/?)([a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?)((?:${TAG_ATTR})*)\s*(\/?)>`,
  "g",
);

/** Semicolon-terminated HTML character reference (named, decimal, or hex). */
export const STRICT_HTML_ENTITY_RE = /&(?:#\d+|#x[\da-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/;

export interface InlineMarkupSpan {
  start: number;
  end: number;
  name: string;
  closing: boolean;
  selfClosing: boolean;
  /** Index of the matching open/close span in the returned array, if paired. */
  pairIndex?: number;
}

function isKnownMarkupTag(name: string): boolean {
  return KNOWN_MARKUP_TAGS.has(name) || name.includes(":");
}

/**
 * Locate real inline HTML/JATS/SVG/MathML tags in mixed plain text without mistaking comparisons
 * like `<LLOQ ... >`, `0 <a < 1 and b>`, or `<key>` for markup.
 *
 * Non-void open tags are accepted only when a matching closing tag appears later; void tags with
 * attributes require at least one `=` attribute value; no tag may span a blank line.
 */
export function findInlineMarkupSpans(text: string): InlineMarkupSpan[] {
  if (!text.includes("<")) return [];
  interface Candidate {
    start: number;
    end: number;
    name: string;
    closing: boolean;
    selfClosing: boolean;
    accepted: boolean;
    pairCandidate?: number;
  }
  const candidates: Candidate[] = [];
  const openStacks = new Map<string, number[]>();

  CANDIDATE_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CANDIDATE_TAG_RE.exec(text)) != null) {
    const raw = match[0];
    if (/\r?\n[ \t]*\r?\n/.test(raw)) continue;
    const closing = match[1] === "/";
    const name = match[2] ?? "";
    const attrs = match[3] ?? "";
    const selfClosing = match[4] === "/";
    if (!isKnownMarkupTag(name)) continue;
    if (closing && (attrs.length > 0 || selfClosing)) continue;

    const start = match.index;
    const end = start + raw.length;

    // Keep <svg>...</svg> and <math>...</math> blocks intact so inner foreign elements stay markup.
    if (!closing && !selfClosing && FOREIGN_HTML_TAGS.has(name)) {
      const closeRe = new RegExp(String.raw`<(\/?)${name}(?=[\s/>])[^>]*>`, "g");
      closeRe.lastIndex = end;
      let depth = 1;
      let foreignEnd = -1;
      let inner: RegExpExecArray | null;
      while ((inner = closeRe.exec(text)) != null) {
        if (inner[1] === "/") {
          depth--;
          if (depth === 0) {
            foreignEnd = inner.index + inner[0].length;
            break;
          }
        } else if (!inner[0].endsWith("/>")) {
          depth++;
        }
      }
      if (foreignEnd > 0) {
        candidates.push({ start, end: foreignEnd, name, closing: false, selfClosing: true, accepted: true });
        CANDIDATE_TAG_RE.lastIndex = foreignEnd;
      }
      continue;
    }

    if (!closing && VOID_HTML_TAGS.has(name)) {
      if (attrs.trim().length > 0 && !attrs.includes("=")) continue;
      candidates.push({ start, end, name, closing: false, selfClosing: true, accepted: true });
      continue;
    }

    if (!closing && selfClosing) {
      candidates.push({ start, end, name, closing: false, selfClosing: true, accepted: true });
      continue;
    }

    if (!closing) {
      const idx = candidates.length;
      candidates.push({ start, end, name, closing: false, selfClosing: false, accepted: false });
      const stack = openStacks.get(name);
      if (stack != null) stack.push(idx);
      else openStacks.set(name, [idx]);
    } else {
      const stack = openStacks.get(name);
      const openIdx = stack?.pop();
      if (openIdx == null) continue;
      const closeIdx = candidates.length;
      const openCandidate = candidates[openIdx];
      if (openCandidate == null) continue;
      openCandidate.accepted = true;
      openCandidate.pairCandidate = closeIdx;
      candidates.push({
        start,
        end,
        name,
        closing: true,
        selfClosing: false,
        accepted: true,
        pairCandidate: openIdx,
      });
    }
  }

  const indexMap = new Map<number, number>();
  const spans: InlineMarkupSpan[] = [];
  for (const [candidateIdx, c] of candidates.entries()) {
    if (!c.accepted) continue;
    indexMap.set(candidateIdx, spans.length);
    spans.push({ start: c.start, end: c.end, name: c.name, closing: c.closing, selfClosing: c.selfClosing });
  }
  for (const [candidateIdx, c] of candidates.entries()) {
    if (!c.accepted || c.pairCandidate == null) continue;
    const spanIdx = indexMap.get(candidateIdx);
    const pairIdx = indexMap.get(c.pairCandidate);
    if (spanIdx != null && pairIdx != null) {
      const span = spans[spanIdx];
      if (span != null) span.pairIndex = pairIdx;
    }
  }
  return spans;
}

function escapePlainSegment(segment: string): string {
  return segment
    .replace(/&(?!(?:#\d+|#x[\da-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Escape stray `<`, `>`, and bare `&` outside recognized markup spans before handing text to an HTML parser. */
export function escapeNonMarkup(text: string, spans: readonly InlineMarkupSpan[]): string {
  if (spans.length === 0) return escapePlainSegment(text);
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) out += escapePlainSegment(text.slice(cursor, span.start));
    out += text.slice(span.start, span.end);
    cursor = span.end;
  }
  if (cursor < text.length) out += escapePlainSegment(text.slice(cursor));
  return out;
}

/**
 * Convert recognized inline HTML markup in plain text to readable text while preserving stray `<`
 * comparisons (such as `<LLOQ`, `p <0.05`) and bare `&` (`R&D`) verbatim.
 */
export function readableMarkupText(text: string, options?: { preserveNewlines?: boolean }): string {
  const spans = findInlineMarkupSpans(text);
  if (spans.length === 0) return text;
  const { document } = parseHTML(escapeNonMarkup(text, spans));
  const rendered = [...document.childNodes].map(readableInlineText).join("");
  if (options?.preserveNewlines === true) {
    return rendered
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  return rendered.replace(/\s+/g, " ").trim();
}

/** Query a single element and return an attribute value. */
export function querySelectorAttr(html: string, selector: string, attr: string): string | null {
  const { document } = parseHTML(html);
  return document.querySelector(selector)?.getAttribute(attr) ?? null;
}

/** Query all elements matching a selector, return attribute values. */
export function querySelectorAllAttr(html: string, selector: string, attr: string): string[] {
  const { document } = parseHTML(html);
  const results: string[] = [];
  for (const el of document.querySelectorAll(selector)) {
    const val = el.getAttribute(attr);
    if (val != null && val.length > 0) results.push(val);
  }
  return results;
}

/** Remove specific elements from HTML and return the cleaned HTML string. */
export function removeElements(html: string, selector: string): string {
  const { document } = parseHTML(html);
  for (const el of document.querySelectorAll(selector)) {
    el.remove();
  }
  return document.toString();
}
