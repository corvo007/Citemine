/**
 * arXiv (ar5iv HTML) selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/types";

export const arxivSelectors: PublisherSelectors = {
  title: ["h1.ltx_title", "h1", "article h1"],
  abstract: ["div.ltx_abstract", "div.abstract", "section.abstract"],
  body: ["article.ltx_document", "div.ltx_page_main", "main", "article"],
  figures: ["figure.ltx_figure", "figure", ".ltx_float figure"],
  references: ["ul.ltx_biblist li", "section.ltx_bibliography li", "ol.ltx_bibitem"],
};

/**
 * Extract image URL from arXiv/ar5iv figure.
 * ar5iv uses standard img.src (LaTeXML-generated).
 * Note: runs in browser context via page.evaluate.
 */
export const arxivImageUrlScript = `(img) => img.src || img.getAttribute("data-src") || ""`;
