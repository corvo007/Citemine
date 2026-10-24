import { parseHTML } from "linkedom";

/**
 * Some publisher article pages show tables without their cells, which live in another resource the
 * page links to. These helpers find those links and put each fetched table back in its place, so
 * the table and its notes are extracted with the article like any inline table.
 *
 * - Springer Nature (link.springer.com, nature.com, biomedcentral.com): each table is its caption
 *   and a "Full size table" link; the table, with its notes, is on a separate /tables/N page.
 * - PLOS (journals.plos.org): each table is an image with its caption; the cells are only in the
 *   article XML the page links to, where each table carries the DOI of the page's table block.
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

const PLOS_TABLE = "div.figure[data-doi]";
const PLOS_TABLE_DOI = /\.t\d+$/;

/** The same-site article XML linked from a PLOS page that shows its tables as images, or null. */
export function plosArticleXmlUrl(html: string, pageUrl: string): string | null {
  const { document } = parseHTML(html);
  const hasTables = [...document.querySelectorAll(PLOS_TABLE)].some((figure) =>
    PLOS_TABLE_DOI.test(figure.getAttribute("data-doi") ?? ""),
  );
  const href = hasTables ? document.querySelector('a[href*="type=manuscript"]')?.getAttribute("href") : null;
  if (href == null || !URL.canParse(href, pageUrl)) return null;
  const url = new URL(href, pageUrl);
  return url.hostname === new URL(pageUrl).hostname ? url.href : null;
}

/** Replace each PLOS table image and its download links with the table (keyed by DOI), under the caption. */
export function inlinePlosTables(html: string, tables: ReadonlyMap<string, string>): string {
  const { document } = parseHTML(html);
  for (const figure of document.querySelectorAll(PLOS_TABLE)) {
    const table = tables.get(figure.getAttribute("data-doi") ?? "");
    if (table == null) continue;
    for (const image of figure.querySelectorAll(".img-box, .figure-inline-download")) image.remove();
    const caption = figure.querySelector(".figcaption");
    if (caption != null) caption.insertAdjacentHTML("afterend", table);
    else figure.insertAdjacentHTML("beforeend", table);
  }
  return document.toString();
}
