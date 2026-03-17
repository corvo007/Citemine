/**
 * IEEE Xplore HTML selectors
 * Limited full-text availability (mostly abstracts)
 * Verified as of 2026-03-17
 */

import type { PublisherSelectors } from "../types";

export const ieeeSelectors: PublisherSelectors = {
  title: ["h1.document-title", "h1", "header h1"],
  abstract: ["div.abstract-text", "div.abstract", "section.abstract", "div#abstract"],
  body: ["div.article-text", "section.article-body", "main", "article", ".document-details"],
  figures: ["figure", ".figure", ".img-wrap"],
  references: ["ol.references li", "div.references li"],
};

/**
 * Note: IEEE Xplore is heavily JavaScript-dependent.
 * Static HTML scraping often fails to get full text.
 * Consider using IEEE Xplore API for metadata only.
 */
