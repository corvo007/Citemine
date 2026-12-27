/**
 * PubMed Central (PMC) HTML selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const pmcSelectors: PublisherSelectors = {
  title: ["h1.content-title", "h1.article-title", "h1"],
  abstract: ["div#abstract-1", "div#eng-abstract", "div.abstract", "div.tsec.sec"],
  body: [".main-article-body", "main", "article", "div#mc", "div.jig-ncbiinpagenav"],
  figures: ["figure", ".figure", "div.fig"],
  references: ["ol.ref-list li", "div.ref-list li", "ol.cit-list li"],
};

/**
 * Extract image URL from PMC figure.
 * PMC may use data-original for full-size images.
 * Note: runs in browser context via page.evaluate.
 */
export const pmcImageUrlScript = `(img) => img.src || img.getAttribute("data-src") || img.getAttribute("data-original") || ""`;
