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

/** Parse HTML table into "header | row" strings for FTS indexing. */
export function parseHtmlTable(html: string): string[] {
  const { document } = parseHTML(html);
  const trs = document.querySelectorAll("tr");
  if (trs.length <= 1) return [];

  const getCells = (tr: ReturnType<typeof document.querySelector>): string[] => {
    if (tr == null) return [];
    const cells: string[] = [];
    for (const cell of tr.querySelectorAll("td, th")) {
      cells.push((cell.textContent ?? "").trim());
    }
    return cells;
  };

  const header = getCells(trs[0]!).join(" | ");
  const rows: string[] = [];
  for (let i = 1; i < trs.length; i++) {
    rows.push(`${header} | ${getCells(trs[i]!).join(" | ")}`);
  }
  return rows;
}

/** Remove specific elements from HTML and return the cleaned HTML string. */
export function removeElements(html: string, selector: string): string {
  const { document } = parseHTML(html);
  for (const el of document.querySelectorAll(selector)) {
    el.remove();
  }
  return document.toString();
}
