/**
 * Wiley Online Library HTML selectors
 * Used as fallback when TDM API is not available
 * Verified working as of 2026-04-09
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const wileySelectors: PublisherSelectors = {
  title: ["h1.citation__title", "h1.article-title", "h1"],
  abstract: [".article-section__abstract", "section.abstract", "div.abstract", "section.article-section--abstract"],
  body: [".article__body", "div.article-body-section", "section.article-section__content", "main", "article"],
  figures: ["figure", ".figure", ".article-figure", ".small-figure"],
  references: ["ul.rlist--references li", "section.article-section--references li", "ol.references li"],
};
