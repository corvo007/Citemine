import { parseHTML } from "linkedom";

/**
 * Springer Nature article pages (link.springer.com, nature.com, biomedcentral.com) show each table
 * as its caption and a "Full size table" link; the table itself, with its notes, is on a separate
 * /tables/N page. These helpers find those links and put each fetched table back in its place, so
 * the table and its notes are extracted with the article like any inline table.
 */

const PLACEHOLDER = 'div.c-article-table[data-container-section="table"]';
const TABLE_LINK = 'a[data-test="table-link"]';

/** Absolute URLs of the same-site table pages linked from inline table placeholders, in page order. */
export function linkedTablePages(html: string, pageUrl: string): string[] {
  const { document } = parseHTML(html);
  const host = new URL(pageUrl).hostname;
  const urls: string[] = [];
  for (const placeholder of document.querySelectorAll(PLACEHOLDER)) {
    const href = placeholder.querySelector(TABLE_LINK)?.getAttribute("href");
    if (href == null || href === "" || !URL.canParse(href, pageUrl)) continue;
    const url = new URL(href, pageUrl);
    if (url.hostname === host && !urls.includes(url.href)) urls.push(url.href);
  }
  return urls;
}

/** The table and its notes from a table page as HTML, or null when the page holds no table. */
export function tableFromTablePage(html: string): string | null {
  const { document } = parseHTML(html);
  const table = document.querySelector("table");
  if (table == null) return null;
  const notes = document.querySelector(".c-article-table-footer");
  return table.outerHTML + (notes?.outerHTML ?? "");
}

/**
 * Replace each placeholder's "Full size table" link with its fetched table, keeping the caption.
 * Placeholders whose table was not fetched stay as they are.
 */
export function inlineLinkedTables(html: string, pageUrl: string, tables: ReadonlyMap<string, string>): string {
  const { document } = parseHTML(html);
  for (const placeholder of document.querySelectorAll(PLACEHOLDER)) {
    const link = placeholder.querySelector(TABLE_LINK);
    const href = link?.getAttribute("href");
    if (link == null || href == null || !URL.canParse(href, pageUrl)) continue;
    const table = tables.get(new URL(href, pageUrl).href);
    if (table == null) continue;
    // The link sits in its own small wrapper next to the caption; the table takes that place.
    const holder = link.parentElement != null && link.parentElement !== placeholder ? link.parentElement : link;
    holder.insertAdjacentHTML("afterend", table);
    holder.remove();
  }
  return document.toString();
}
