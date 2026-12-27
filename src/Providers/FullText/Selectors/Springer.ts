/**
 * Springer Link HTML selectors
 * Same platform as Nature/BMC
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const springerSelectors: PublisherSelectors = {
  title: ["h1.c-article-title", "h1", "header h1"],
  abstract: ["div#Abs1-content", "section[data-title='Abstract']", "div.abstract"],
  body: ["div.c-article-body", "main#main-content", "article", "main"],
  figures: ["figure", "div.c-article-section__figure"],
  references: ["ol.c-article-references li", "div#Bib1 li"],
};
