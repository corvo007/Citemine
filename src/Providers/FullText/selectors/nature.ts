/**
 * Nature Communications / Springer Nature HTML selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/types";

export const natureSelectors: PublisherSelectors = {
  title: ["h1.c-article-title", "h1", "header h1"],
  abstract: ["div#Abs1-content", "div.c-article-teaser-text", "section.abstract"],
  body: ["div.c-article-body", "main#main-content", "article", "main"],
  figures: ["figure", "div.c-article-section__figure", ".figure"],
  references: ["ol.c-article-references li", "div#Bib1 li"],
};
