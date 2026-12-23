/**
 * IEEE Xplore HTML selectors
 * Verified as of 2026-04-09 (Angular SPA — requires JS rendering)
 *
 * Full text requires subscription — only abstract + section headers
 * are freely available. We still extract what's visible.
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const ieeeSelectors: PublisherSelectors = {
  title: ["h1.document-title", "h1"],
  abstract: ["div.abstract-text"],
  body: [".document-main-left-trail-content", "section.tab-pane", "div.document-text", "div.article-text"],
  figures: ["figure", ".figure"],
  references: ["ol.references li", "div.references li"],
};
