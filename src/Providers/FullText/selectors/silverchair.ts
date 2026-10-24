/**
 * ACS Publications (pubs.acs.org) HTML selectors
 * Same page template as OUP (article-body / widget-items / ContentTab). Without a selector the generic
 * pass picks a 147-word citation block over the article (the page's <article> element is not the body).
 * Verified 2026-10-24 on a full-text page opened in the browser through the institutional proxy.
 */

import type { PublisherSelectors } from "@/Providers/FullText/types";

export const acsSelectors: PublisherSelectors = {
  title: ["h1.article-title", "h1"],
  abstract: ["section.abstract", "div.abstract"],
  body: ["div.article-body", "#ContentTab", "div.widget-items", "main"],
  figures: ["figure", ".fig-section"],
  references: ["ol.references li", "div.ref-list li", "li.reference"],
};
