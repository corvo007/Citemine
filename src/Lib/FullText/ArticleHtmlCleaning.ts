import { parseHTML } from "linkedom";
import { randomUUID } from "node:crypto";
import { readableInlineText, readablePrivateCharacter, readableTex } from "@/Lib/Html/HtmlParser";

/** Protect article evidence from generic readability rules for navigation and footnotes. */
export function prepareArticleHtml(
  html: string,
  url: string,
): { html: string; restoreContent: (markdown: string) => string } {
  const { document } = parseHTML(html);
  removeArticleControls(document);
  // Silverchair pages (ACS, OUP, RSC) class section titles "jumplink-heading"; readability removes
  // anything classed like a jump link, and every such section title went with it.
  for (const heading of document.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (/jump/i.test(heading.getAttribute("class") ?? "")) heading.removeAttribute("class");
  }
  showLightboxTables(document);
  foldFloatLabels(document);
  unwrapLayoutTables(document);
  unwrapEmphasis(document);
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
      // JAMA sets a figure's description after its image; keep it with the label.
      const description = wrapper.querySelector(".figure-caption");
      if (description != null) heading.after(description);
    }
  }
  // Some publishers style divs as headings; restore semantics before Markdown conversion. JAMA does
  // this for every section, including the abstract, key points, article information and references
  // ("section-type-acknowledgements"), whose heading also holds a "Back to top" link.
  for (const element of document.querySelectorAll("div[class*='section-type-']")) {
    const level = [...element.classList].find((name) => /^h[2-6]$/.test(name));
    if (level == null) continue;
    const heading = document.createElement(level);
    heading.textContent = (element.querySelector(".heading-text") ?? element).textContent?.trim() ?? "";
    element.replaceWith(heading);
  }
  protectFigureCaptions(document, inline.protect);
  protectScripts(document, inline.protect);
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
  // a.easyScholarDOI: an icon link the easyScholar browser extension adds after every DOI. The
  // connector captures the page as the user's browser shows it, extension additions included.
  for (const node of document.querySelectorAll(
    ".figure-table-links, .figure-table-links-bottom, .figpopup, .table-actions, .fig-actions, a.easyScholarDOI",
  ))
    node.remove();
  for (const node of document.querySelectorAll("a, button")) {
    const label = readableInlineText(node).replace(/\s+/g, " ").trim();
    const href = node.getAttribute("href") ?? "";
    if (
      /^(?:Open (?:table )?in (?:a )?new tab|(?:Open in )?figure viewer|Show full caption|View (?:large|larger image)|Download (?:figure|table|PowerPoint|slide)|PowerPoint)$/i.test(
        label,
      ) ||
      (/^Google Scholar$/i.test(label) && /scholar\.google\./i.test(href))
    )
      node.remove();
  }
}

/**
 * Put each figure and table label at the start of its caption ("Figure 1. <caption>"), so the caption
 * is indexed as text in its section and "Table 1. ..." attaches to its table. A figure's caption
 * stays in its figcaption: readability rebuilds a figure from its image and figcaption and drops any
 * other text inside it. A table's caption goes before the table.
 * - PMC titles each float with a heading (h2–h5 "obj_head") holding the label, or the label and
 *   caption title. As a heading it starts a new section: the paragraphs after the figure are filed
 *   under "Figure 1." and a caption held only in the heading is not indexed. Its image zoom link
 *   carries only the image's alt label.
 * - Frontiers puts each figure, with its figcaption and descriptive alt text, inside a lightbox
 *   button, which readability removes with every other button; the table caption follows the table.
 * - Silverchair (ACS, OUP, RSC) wraps each image in a zoom link and labels the figure above it; ACS
 *   repeats the label in the figcaption, RSC does not. A table note keeps its letter in a span
 *   beside the note's paragraph. JAMA's zoom link points to a signed image URL, which reached the
 *   text between the figure's title and its description.
 */
function foldFloatLabels(document: Document): void {
  // Wiley sets each table caption in a <header>, and LWW each table's notes in a <footer> right after
  // the table; readability removes both as page chrome.
  for (const header of document.querySelectorAll("header[class*='caption'], table + footer")) {
    const block = document.createElement("div");
    block.innerHTML = header.innerHTML;
    header.replaceWith(block);
  }
  for (const head of document.querySelectorAll("figure > .obj_head, section.tw > .obj_head")) {
    if (!/^H[1-6]$/.test(head.tagName)) continue;
    const caption = [...(head.parentElement?.children ?? [])].find(
      (child) => child.tagName === "FIGCAPTION" || child.classList.contains("caption"),
    );
    foldLabel(head, caption, document);
  }
  for (const zoom of document.querySelectorAll("a.tileshop, a.fig-link, .figure-table-image > a")) {
    zoom.replaceWith(...zoom.childNodes);
  }
  for (const label of document.querySelectorAll("figure > .fig-label")) {
    const caption = label.parentElement?.querySelector("figcaption");
    if (caption?.querySelector(".fig-label") != null) label.remove();
    else foldLabel(label, caption, document);
  }
  // The Lancet sets a table note's letter in a div beside the note, as Silverchair does in a span.
  for (const label of document.querySelectorAll(".fn > .fn-label, figure.table [role='doc-footnote'] > .label")) {
    const note =
      [...(label.parentElement?.children ?? [])].find((child) => child.tagName === "P") ??
      label.parentElement?.querySelector("[role='paragraph']");
    if (note != null) foldLabel(label, note, document);
  }
  // Atypon (Science, SPJ, The Lancet) closes a table's figure with a figcaption holding the title, then
  // the notes; Cell Press leaves the title's label and text unwrapped. The title goes before the
  // table; the notes stay after it.
  for (const label of document.querySelectorAll("figure.table > figcaption > .heading")) {
    const title = document.createElement("div");
    title.className = "caption";
    const text = label.nextElementSibling;
    label.before(title);
    title.append(label, ...(text?.getAttribute("role") === "paragraph" ? [text] : []));
  }
  for (const caption of document.querySelectorAll("figure.table > figcaption > .caption")) {
    if (caption.closest("figure")?.querySelector("table") != null) caption.closest("figure")?.prepend(caption);
  }
  for (const button of document.querySelectorAll("button.ArticleFigure__figureButton")) {
    button.replaceWith(...button.childNodes);
  }
  for (const label of document.querySelectorAll(".ArticleFigure__title")) {
    foldLabel(label, label.closest(".ArticleFigure")?.querySelector("figcaption"), document);
  }
  for (const label of document.querySelectorAll(".ArticleTable__title")) {
    const caption = label.closest(".ArticleTable")?.querySelector(".ArticleTable__description");
    if (caption != null) label.after(caption);
    foldLabel(label, caption, document);
  }
  // An alt that only names the float or the file, or sends the reader to the caption (ACS, RSC,
  // Wiley), says nothing the caption does not.
  for (const img of document.querySelectorAll("img[alt]")) {
    if (UNINFORMATIVE_ALT.test(img.getAttribute("alt")?.trim() ?? "")) img.setAttribute("alt", "");
  }
}

const UNINFORMATIVE_ALT =
  /^(?:(?:Fig(?:ure)?|Table|Scheme|Chart)\.?\s*[A-Z]?\d+[A-Za-z]?\s*[.:|]*(?:\s*Refer to the image caption for details\.?)?|Details are in the caption following the image|The caption contains a description of this image\.?|graphic file with name \S+|thumbnail|image)$/i;

/** Move a float's label to the start of its caption; with no caption, the label becomes the caption. */
function foldLabel(label: Element, caption: Element | null | undefined, document: Document): void {
  if (caption == null) {
    const holder = document.createElement(label.closest("figure") != null ? "figcaption" : "p");
    holder.innerHTML = label.innerHTML;
    label.replaceWith(holder);
    return;
  }
  (caption.querySelector("p") ?? caption).insertAdjacentHTML("afterbegin", `${label.innerHTML} `);
  label.remove();
}

/**
 * Lightbox tables: the article shows an icon and caption linking to a hidden copy of the table, which
 * readability drops with other hidden content. Put the hidden copy, with its label and caption, where
 * the first link is (Spandidos: fancybox link; MDPI: a popup div with href, inside the inline wrapper
 * whose caption the copy repeats).
 */
function showLightboxTables(document: Document): void {
  const shown = new Set<Element>();
  for (const link of document.querySelectorAll("a.fancybox[href^='#'], .html-tablepopup[href^='#']")) {
    const target = document.getElementById(link.getAttribute("href")?.slice(1) ?? "");
    if (target == null || shown.has(target) || target.querySelector("td, th") == null) continue;
    shown.add(target);
    const hidden = target.parentElement?.closest("[style*='display:none'], [style*='display: none']");
    target.removeAttribute("style");
    target.classList.remove("mfp-hide");
    (link.closest(".html-table-wrap") ?? link).replaceWith(target);
    if (hidden != null && (hidden.textContent ?? "").trim() === "") hidden.remove();
  }
}

/**
 * Tables that only lay text out are not data. PMC sets each display equation as a one-row table
 * (formula, number): its content becomes text. A one-row table holding an image puts a thumbnail next
 * to its caption (Dovepress shows each table that way): it becomes a figure with that caption, which
 * readability keeps and reads as image plus caption text.
 */
function unwrapLayoutTables(document: Document): void {
  for (const table of document.querySelectorAll("table")) {
    if (table.parentElement?.closest("table") != null) continue;
    const cells = [...table.querySelectorAll("td, th")];
    if (table.matches(".disp-formula")) {
      const block = document.createElement("div");
      block.innerHTML = cells.map((cell) => cell.innerHTML).join(" ");
      table.replaceWith(block);
    } else if (table.querySelectorAll("tr").length === 1 && table.querySelector("img") != null) {
      const images = cells.filter(
        (cell) => cell.querySelector("img") != null && (cell.textContent ?? "").trim() === "",
      );
      const text = cells.filter((cell) => !images.includes(cell)).map((cell) => cell.innerHTML);
      const figure = document.createElement("figure");
      figure.innerHTML =
        images.map((cell) => cell.innerHTML).join("") +
        (text.length > 0 ? `<figcaption>${text.join(" ")}</figcaption>` : "");
      table.replaceWith(figure);
    }
  }
}

/**
 * Emphasis is typography, not evidence text: the JATS, publisher API and PDF paths store it as plain
 * text, while readability's Markdown kept it as "*in vitro*" and "**Importance**", shown raw on
 * evidence cards. Unwrapped before conversion, a word set partly in bold or italics is one word too.
 */
function unwrapEmphasis(document: Document): void {
  for (const node of document.querySelectorAll("b, strong, i, em, u")) {
    if (node.closest("math, mjx-container, .MathJax, .katex, pre, code") != null) continue;
    node.replaceWith(...node.childNodes);
  }
}

function preserveArticleInline(document: Document, url: string) {
  const prefix = `CITEMINEINLINE${randomUUID().replace(/-/g, "")}`;
  const replacements = new Map<string, string>();
  const protectMarkdown = (node: Element, markdown: string) => {
    const token = `${prefix}${replacements.size}END`;
    replacements.set(token, markdown);
    node.replaceWith(document.createTextNode(token));
  };
  // Text goes into the Markdown as Markdown text: its backslashes (TeX) escaped like the rest of the
  // page's, so the text reads as written once markdownToRegions drops the escapes.
  const protect = (node: Element, text: string) => protectMarkdown(node, text.replaceAll("\\", "\\\\"));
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
  preserveArticleLinks(document, url, protectMarkdown);
  return {
    protect,
    restore(markdown: string): string {
      for (const [token, replacement] of [...replacements].reverse())
        markdown = markdown.replaceAll(token, () => replacement);
      return markdown;
    },
  };
}

/**
 * Readability rebuilds a figure from its image and caption and keeps each distinct piece of caption
 * text once, so a repeated subscript, italic n or panel letter was dropped (279 of 471 captions on
 * saved pages, most of them PMC). Each such caption goes through as one piece of text. Captions under
 * 10 characters are left alone: readability does not rebuild those figures.
 */
function protectFigureCaptions(document: Document, protect: (node: Element, text: string) => void): void {
  for (const caption of document.querySelectorAll("figure figcaption")) {
    if (caption.closest("figure")?.querySelector("img, video, picture, source") == null) continue;
    const text = readableInlineText(caption).replace(/\s+/g, " ").trim();
    if (text.length < 10) continue;
    const holder = document.createElement("span");
    caption.replaceChildren(holder);
    protect(holder, text);
  }
}

/**
 * Defuddle's Markdown puts a space on each side of a sub/superscript ("B <sub>4</sub> C" for B₄C), and
 * one left as HTML in a paragraph made the later tag cleanup read a literal "<" as a tag and drop the
 * text after it. Written as the JATS path writes them, they stay against their word ("B_(4)C"). Runs
 * after the figure steps, which compare caption text with image alt text. Tables render their own
 * cells; a superscript still holding a link is left to Defuddle's footnote handling.
 */
function protectScripts(document: Document, protect: (node: Element, text: string) => void): void {
  for (const node of document.querySelectorAll("sub, sup")) {
    if (node.parentElement?.closest("sub, sup, table, math, mjx-container, .MathJax, .katex, pre, code") != null)
      continue;
    if (node.querySelector("a") != null) continue;
    // Spacing inside the script ("<sup>4&nbsp;</sup>") is not part of it.
    const text = [...node.childNodes].map(readableInlineText).join("").trim();
    protect(node, text.length > 0 ? `${node.localName === "sup" ? "^" : "_"}(${text})` : "");
  }
}

function preserveArticleLinks(
  document: Document,
  url: string,
  protect: (node: Element, markdown: string) => void,
): void {
  for (const node of document.querySelectorAll("a[href]")) {
    // Atypon pages (Cell, The Lancet, Science) set paragraphs as div[role=paragraph], ScienceDirect as
    // div.u-margin-s-bottom. Readability removed their author-year citation links (a[href^="#"]
    // classed "reference-…") with the cited names, and renumbered numeric ones as its own footnotes,
    // so Science's "(40–42)" came out "(31 – 32)"; on ScienceDirect every citation, figure and table
    // reference went with its text ("alternatives.,,,,", "as shown in.").
    if (
      node.closest(
        "p, [role='paragraph'], div.u-margin-s-bottom, figcaption, td, th, li, dt, dd, h2, h3, h4, h5, h6",
      ) == null
    )
      continue;
    if (node.closest("nav, aside, [role='navigation'], [role='complementary']") != null) continue;
    const label = readableInlineText(node).replace(/\s+/g, " ").trim();
    const href = node.getAttribute("href") ?? "";
    if (label.length === 0 || !URL.canParse(href, url)) continue;
    const destination = new URL(href, url);
    // ScienceDirect links terms to its generated topic pages: site navigation, the term is the text.
    if (/sciencedirect/i.test(destination.hostname) && destination.pathname.startsWith("/topics/")) {
      node.replaceWith(...node.childNodes);
      continue;
    }
    if (!["http:", "https:", "mailto:"].includes(destination.protocol)) {
      // Script links in text (Silverchair equation and note references, "eq 4") keep only their label;
      // their classes ("split-view-modal") match readability's removal rules, which took the label too.
      if (destination.protocol === "javascript:") node.replaceWith(...node.childNodes);
      continue;
    }
    // Tables remain raw HTML through readability. Markdown destinations would be parsed as HTML tags later.
    if (node.closest("table") != null) {
      node.setAttribute("href", destination.href);
      continue;
    }
    const escaped = label.replace(/([\\[\]])/g, "\\$1");
    // Superscript bibliography markers need a boundary; scientific exponents remain untouched. The
    // marker is a link inside <sup>, or a link holding only a <sup> (The Lancet, Cell Press, older PMC
    // articles; ScienceDirect nests it in spans), which came out as "[^(6)](…)".
    const sup = node.parentElement?.tagName === "SUP" ? node.parentElement : null;
    const inner = node.querySelector("sup");
    const marker = (inner ?? sup)?.textContent?.trim() ?? "";
    const whole = inner != null ? node.textContent?.trim() : label;
    const isCitation = marker === whole && /^[\d,\s–-]+$/.test(marker);
    const text = `[${isCitation ? marker : escaped}](<${destination.href}>)`;
    protect(isCitation && sup != null ? sup : node, isCitation ? ` [${text}]` : text);
  }
}

function preserveTables(document: Document, tables: Map<string, string>) {
  const prefix = `CITEMINETABLE${randomUUID().replace(/-/g, "")}`;
  for (const table of document.querySelectorAll("table")) {
    if (table.querySelector("td, th") == null || table.parentElement?.closest("table") != null) continue;
    // arXiv (LaTeXML) sets equations as tables; readability turns those into math, so leave them to it.
    if (table.matches(".ltx_equationgroup, .ltx_eqn_table, .ltx_equation")) continue;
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
      for (const [token, table] of tables) markdown = markdown.replaceAll(token, () => `\n\n${table}\n\n`);
      return markdown;
    },
  };
}
