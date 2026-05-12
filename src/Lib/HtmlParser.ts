/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-non-null-assertion */
/**
 * HTML parsing utilities backed by linkedom.
 * Replaces regex-based HTML manipulation across the codebase (CLAUDE.md lesson #31).
 */

import { parseHTML } from "linkedom";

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
