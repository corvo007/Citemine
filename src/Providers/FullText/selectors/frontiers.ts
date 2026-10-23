/**
 * Frontiers HTML selectors
 * Verified working as of 2026-04-09 (V4 redesign: JournalFullText → ArticleContent)
 */

import type { PublisherSelectors } from "@/Providers/FullText/types";

export const frontiersSelectors: PublisherSelectors = {
  title: ["h1.article-title", "h1", "header h1"],
  abstract: ["div.JournalAbstract", "div.abstract", "section.abstract"],
  body: [".ArticleContent", ".ArticleDetailsV4__main", "div.JournalFullText", "div.article-section", "main"],
  figures: ["div.figure", "figure", ".JournalFigure"],
  references: ["div.References li", "ol.ReferencesCited li", ".reference"],
};
