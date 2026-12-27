/**
 * Oxford University Press (OUP) HTML selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const oupSelectors: PublisherSelectors = {
  title: ["h1.wi-article-title", "h1.article-title", "h1"],
  abstract: ["section.abstract", "div.abstract", ".widget-items .abstract", "div#abstract"],
  body: ["div.article-body", "div.widget-items", "main", "article", "#ContentTab"],
  figures: ["figure", ".figure", ".fig"],
  references: ["div.ref-list li", "ol.cit-list li", "ol.references li"],
};
