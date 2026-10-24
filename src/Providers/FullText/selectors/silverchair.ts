/**
 * Silverchair article template (ACS Publications, Royal Society of Chemistry; OUP keeps its own list)
 * HTML selectors: article-body / ContentTab / widget-items. Without a selector the generic pass picks a
 * 147-word citation block on ACS (the page's <article> element is not the body) and loses the section
 * structure on RSC (tables filed under "Visual Abstract").
 * Verified 2026-10-24 on full-text pages saved from the browser (ACS through the institutional proxy).
 */

import type { PublisherSelectors } from "@/Providers/FullText/types";

export const silverchairSelectors: PublisherSelectors = {
  title: ["h1.article-title", "h1"],
  abstract: ["section.abstract", "div.abstract"],
  body: ["div.article-body", "#ContentTab", "div.widget-items", "main"],
  figures: ["figure", ".fig-section"],
  references: ["ol.references li", "div.ref-list li", "li.reference"],
};
