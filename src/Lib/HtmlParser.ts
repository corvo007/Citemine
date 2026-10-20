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
