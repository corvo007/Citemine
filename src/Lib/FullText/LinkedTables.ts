import { parseHTML } from "linkedom";

/**
 * Some publisher article pages show tables without their cells, which live in another resource the
 * page links to. These helpers find those links and put each fetched table back in its place, so
 * the table and its notes are extracted with the article like any inline table.
 *
 * - Springer Nature (link.springer.com, nature.com, biomedcentral.com): each table is its caption
 *   and a "Full size table" link; the table, with its notes, is on a separate /tables/N page.
 * - HighWire (BMJ, eNeuro, J Neurosci, CMAJ, ...): each table is a "View inline" link and its
 *   caption; the link loads the table and its notes from /highwire/markup/<id>/expansion.
 * - PLOS (journals.plos.org): each table is an image with its caption; the cells are only in the
 *   article XML the page links to, where each table carries the DOI of the page's table block.
 */

interface TableLinkSite {
  placeholder: string;
  link: string;
  /** Attribute of the link holding the table's URL. */
  attribute: string;
  /** Block around the link that goes once the table is in (default: the link's own wrapper). */
  holder?: string;
  /** Element the table follows; without one the table takes the link block's place. */
  after?: string;
}

const LINKED_TABLE_SITES: TableLinkSite[] = [
  {
    placeholder: 'div.c-article-table[data-container-section="table"]',
    link: 'a[data-test="table-link"]',
    attribute: "href",
  },
  // The link block comes before the caption, so the table goes after the caption.
  {
    placeholder: "div.table",
    link: "a.table-expand-inline[data-table-url]",
    attribute: "data-table-url",
    holder: ".table-inline",
    after: ":scope > .table-caption",
  },
];

/** Each table placeholder with its link and the table's absolute URL. */
function tableLinks(document: Document, pageUrl: string) {
  const found: Array<{ site: TableLinkSite; placeholder: Element; link: Element; url: string }> = [];
  for (const site of LINKED_TABLE_SITES) {
    for (const placeholder of document.querySelectorAll(site.placeholder)) {
      const link = placeholder.querySelector(site.link);
      // A link belongs to its nearest placeholder (BMJ nests one table block inside another).
      if (link == null || link.closest(site.placeholder) !== placeholder) continue;
      const value = link.getAttribute(site.attribute);
      if (value == null || value === "" || !URL.canParse(value, pageUrl)) continue;
      found.push({ site, placeholder, link, url: new URL(value, pageUrl).href });
    }
  }
  return found;
}

/** Absolute URLs of the same-site table resources linked from inline table placeholders, in page order. */
export function linkedTablePages(html: string, pageUrl: string): string[] {
  const { document } = parseHTML(html);
  const host = new URL(pageUrl).hostname;
  const urls: string[] = [];
  for (const { url } of tableLinks(document, pageUrl)) {
    if (new URL(url).hostname === host && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

/** The table and its notes from a table page or fragment as HTML, or null when it holds no table. */
export function tableFromTablePage(html: string): string | null {
  const { document } = parseHTML(html);
  const table = document.querySelector("table");
  if (table == null) return null;
  const notes = document.querySelector(".c-article-table-footer, .table-foot");
  return table.outerHTML + (notes?.outerHTML ?? "");
}

/**
 * Put each fetched table in its placeholder, keeping the caption, and drop the link that loaded it.
 * Placeholders whose table was not fetched stay as they are.
 */
export function inlineLinkedTables(html: string, pageUrl: string, tables: ReadonlyMap<string, string>): string {
  const { document } = parseHTML(html);
  for (const { site, placeholder, link, url } of tableLinks(document, pageUrl)) {
    const table = tables.get(url);
    if (table == null) continue;
    // Springer Nature's link sits in its own small wrapper next to the caption.
    const holder =
      site.holder != null
        ? (link.closest(site.holder) ?? link)
        : link.parentElement != null && link.parentElement !== placeholder
          ? link.parentElement
          : link;
    const anchor = site.after != null ? placeholder.querySelector(site.after) : null;
    (anchor ?? holder).insertAdjacentHTML("afterend", table);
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
