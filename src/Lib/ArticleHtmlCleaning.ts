import { parseHTML } from "linkedom";
import { randomUUID } from "node:crypto";

/** Preserve accessible data tables while readability removes presentation-only publisher UI. */
export function prepareArticleHtml(html: string): { html: string; restoreTables: (markdown: string) => string } {
  const { document } = parseHTML(html);
  // JAMA repeats the same figures in a secondary tab and the article body.
  if (document.querySelector(".article-full-text .figure-table-wrapper") != null) {
    document.querySelector("#figure-table-tab")?.remove();
  }
  for (const element of document.querySelectorAll(".figure-table-links, .figure-table-links-bottom")) element.remove();
  for (const wrapper of document.querySelectorAll("figure, .figure-table-wrapper")) {
    const label = wrapper.querySelector(".figure-label, .table-label, figcaption");
    const title = label?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    for (const img of wrapper.querySelectorAll("img[alt]")) {
      const alt = img.getAttribute("alt")?.replace(/\s+/g, " ").trim() ?? "";
      if (alt.length > 0 && title.includes(alt)) img.setAttribute("alt", "");
    }
    if (wrapper.querySelector("table") != null) {
      for (const image of wrapper.querySelectorAll(".figure-table")) {
        if (image.querySelector("img") != null && image.querySelector("table") == null) image.remove();
      }
    }
    if (label != null && label.matches(".figure-label, .table-label")) {
      const heading = document.createElement("h5");
      heading.textContent = title;
      label.replaceWith(heading);
    }
  }
  // Some publishers style divs as headings; restore semantics before Markdown conversion.
  for (const element of document.querySelectorAll("div.section-type-section")) {
    const level = [...element.classList].find((name) => /^h[2-6]$/.test(name));
    if (level == null) continue;
    const heading = document.createElement(level);
    heading.textContent = element.textContent?.trim() ?? "";
    element.replaceWith(heading);
  }
  const tables = new Map<string, string>();
  return preserveTables(document, tables);
}

function preserveTables(document: Document, tables: Map<string, string>) {
  const prefix = `CITEMINETABLE${randomUUID().replace(/-/g, "")}`;
  for (const table of document.querySelectorAll("table")) {
    if (table.querySelector("td, th") == null || table.parentElement?.closest("table") != null) continue;
    const token = `${prefix}${tables.size}END`;
    tables.set(token, table.outerHTML);
    const placeholder = document.createElement("p");
    placeholder.textContent = token;
    // Accessible tables can sit under sr-only/aria-hidden wrappers next to image representations.
    const parent = table.parentElement;
    if (
      parent != null &&
      parent.children.length === 1 &&
      parent.matches(".sr-only, .visually-hidden, [aria-hidden='true']")
    ) {
      parent.replaceWith(placeholder);
    } else {
      table.replaceWith(placeholder);
    }
  }
  return {
    html: document.toString(),
    restoreTables(markdown: string): string {
      for (const [token, table] of tables) markdown = markdown.replaceAll(token, `\n\n${table}\n\n`);
      return markdown;
    },
  };
}
