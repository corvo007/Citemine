import { parseHTML } from "linkedom";
import { randomUUID } from "node:crypto";
import { readableInlineText, readablePrivateCharacter, readableTex } from "@/Lib/HtmlParser";

/** Protect article evidence from generic readability rules for navigation and footnotes. */
export function prepareArticleHtml(
  html: string,
  url: string,
): { html: string; restoreContent: (markdown: string) => string } {
  const { document } = parseHTML(html);
  removeArticleControls(document);
  joinFormattedWordFragments(document);
  const inline = preserveArticleInline(document, url);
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
  const prepared = preserveTables(document, tables);
  return {
    html: prepared.html,
    restoreContent(markdown: string): string {
      return inline.restore(prepared.restoreTables(markdown));
    },
  };
}

function removeArticleControls(document: Document): void {
  for (const node of document.querySelectorAll(
    ".figure-table-links, .figure-table-links-bottom, .figpopup, .table-actions, .fig-actions",
  ))
    node.remove();
  for (const node of document.querySelectorAll("a, button")) {
    const label = readableInlineText(node).replace(/\s+/g, " ").trim();
    const href = node.getAttribute("href") ?? "";
    if (
      /^(?:Open in (?:a )?new tab|View (?:large|larger image)|Download (?:figure|table|PowerPoint))$/i.test(label) ||
      (/^Google Scholar$/i.test(label) && /scholar\.google\./i.test(href))
    )
      node.remove();
  }
}

function joinFormattedWordFragments(document: Document): void {
  for (const node of document.querySelectorAll("b, strong, i, em, u")) {
    if (node.closest("math, mjx-container, .MathJax, .katex, pre, code") != null) continue;
    const text = node.textContent ?? "";
    const previous = node.previousSibling?.textContent ?? "";
    const next = node.nextSibling?.textContent ?? "";
    if (
      (/[\p{L}\p{N}]$/u.test(previous) && /^[\p{L}\p{N}]/u.test(text)) ||
      (/[\p{L}\p{N}]$/u.test(text) && /^[\p{L}\p{N}]/u.test(next))
    )
      node.replaceWith(...node.childNodes);
  }
}

function preserveArticleInline(document: Document, url: string) {
  const prefix = `CITEMINEINLINE${randomUUID().replace(/-/g, "")}`;
  const replacements = new Map<string, string>();
  const protect = (node: Element, text: string) => {
    const token = `${prefix}${replacements.size}END`;
    replacements.set(token, text);
    node.replaceWith(document.createTextNode(token));
  };
  for (const node of document.querySelectorAll("tex-math, script[type^='math/']"))
    protect(node, readableTex(node.textContent ?? ""));
  for (const node of document.querySelectorAll("img[alt]")) {
    const alt = node.getAttribute("alt") ?? "";
    if (alt.includes("\\begin{document}")) protect(node, readableTex(alt));
  }
  for (const node of document.querySelectorAll("private-char"))
    protect(node, readablePrivateCharacter(node.getAttribute("description") ?? node.getAttribute("name") ?? ""));
  for (const node of document.querySelectorAll("svg")) {
    // MathJax/MathML has a semantic representation that Defuddle already understands.
    if (node.closest("math, mjx-container, .MathJax, .MathJax_SVG, .katex") != null) continue;
    const label = node.getAttribute("aria-label") ?? node.querySelector("title, desc")?.textContent ?? "";
    protect(node, label || "[unresolved graphic]");
  }
  preserveArticleLinks(document, url, protect);
  return {
    restore(markdown: string): string {
      for (const [token, replacement] of [...replacements].reverse())
        markdown = markdown.replaceAll(token, replacement);
      return markdown;
    },
  };
}

function preserveArticleLinks(document: Document, url: string, protect: (node: Element, text: string) => void): void {
  for (const node of document.querySelectorAll("a[href]")) {
    if (node.closest("p, figcaption, td, th, li, dt, dd, h2, h3, h4, h5, h6") == null) continue;
    if (node.closest("nav, aside, [role='navigation'], [role='complementary']") != null) continue;
    const label = readableInlineText(node).replace(/\s+/g, " ").trim();
    const href = node.getAttribute("href") ?? "";
    if (label.length === 0 || !URL.canParse(href, url)) continue;
    const destination = new URL(href, url);
    if (!["http:", "https:", "mailto:"].includes(destination.protocol)) continue;
    // Tables remain raw HTML through readability. Markdown destinations would be parsed as HTML tags later.
    if (node.closest("table") != null) {
      node.setAttribute("href", destination.href);
      continue;
    }
    const escaped = label.replace(/([\\[\]])/g, "\\$1");
    // Superscript bibliography markers need a boundary; scientific exponents remain untouched.
    const sup = node.parentElement?.tagName === "SUP" ? node.parentElement : null;
    const isCitation = sup != null && sup.textContent?.trim() === label && /^[\d,\s–-]+$/.test(label);
    const text = `[${escaped}](<${destination.href}>)`;
    protect(isCitation ? sup : node, isCitation ? ` [${text}]` : text);
  }
}

function preserveTables(document: Document, tables: Map<string, string>) {
  const prefix = `CITEMINETABLE${randomUUID().replace(/-/g, "")}`;
  for (const table of document.querySelectorAll("table")) {
    if (table.querySelector("td, th") == null || table.parentElement?.closest("table") != null) continue;
    const token = `${prefix}${tables.size}END`;
    tables.set(token, table.outerHTML);
    // A one-cell table holding the token: readability's removal rules keep sections that contain a
    // table (a short appendix with one table is not a "thin trailing section"), and its standardize
    // step unwraps one-cell tables, so the Markdown still carries the token as a paragraph.
    const placeholder = document.createElement("table");
    placeholder.innerHTML = `<tbody><tr><td><p>${token}</p></td></tr></tbody>`;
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
