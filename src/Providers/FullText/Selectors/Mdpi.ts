/**
 * MDPI HTML selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const mdpiSelectors: PublisherSelectors = {
  title: ["h1.title", "h1.article-title", "header h1"],
  abstract: ["section#html-abstract div.html-p", "div.art-abstract", "div.abstract-content"],
  body: ["div.html-body", "main article", "article", "main"],
  figures: ["div.figure", "figure", "div.art-figures figure"],
  references: ["section#html-references_list li", "ol.references li", "div.reference-list li"],
};

/**
 * Extract image URL from MDPI figure element.
 * Handles lazy-loaded images (data-src, data-lazy-src).
 * Note: runs in browser context via page.evaluate, not in Node.js directly.
 */
export const mdpiImageUrlScript = `(img) => img.src || img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || ""`;
