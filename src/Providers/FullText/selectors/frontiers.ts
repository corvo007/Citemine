/**
 * Frontiers HTML selectors
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "../types";

export const frontiersSelectors: PublisherSelectors = {
  title: ["h1.article-title", "h1", "header h1"],
  abstract: ["div.JournalAbstract", "div.abstract", "section.abstract"],
  body: ["div.JournalFullText", "div.article-section", "main", "article"],
  figures: ["div.figure", "figure", ".JournalFigure"],
  references: ["div.References li", "ol.ReferencesCited li", ".reference"],
};
