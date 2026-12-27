/**
 * Taylor & Francis HTML selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const taylorSelectors: PublisherSelectors = {
  title: ["h1.citation__title", "span.NLM_article-title", "h1"],
  abstract: ["div.abstractSection", "div.hlFld-Abstract", "div.abstract", "section.abstract"],
  body: ["div.hlFld-Fulltext", "main", "article", "div.article-body"],
  figures: ["figure", ".figure", ".table-image", "div.fig"],
  references: ["ul.references li", "div.references li", "ol.references li"],
};
