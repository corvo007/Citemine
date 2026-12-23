/**
 * PLOS HTML selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const plosSelectors: PublisherSelectors = {
  title: ["h1#artTitle", "h1.article-title", "header h1"],
  abstract: ["div.abstract-content", "div.abstract", "section.abstract"],
  body: ["div#artText", "div.article-text", "article", "main"],
  figures: ["figure", ".figure", "div.figure"],
  references: ["ol.references li", "div.ref-list li", ".reference"],
};

/**
 * Extract image URL from PLOS figure.
 * May use srcset for responsive images.
 * Note: runs in browser context via page.evaluate.
 */
export const plosImageUrlScript = `(img) => img.src || img.getAttribute("data-src") || (img.getAttribute("srcset") || "").split(",")[0].trim() || ""`;
