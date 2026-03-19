/**
 * IEEE Xplore HTML selectors
 * Verified as of 2026-03-19
 *
 * Full text requires subscription — only abstract + first paragraph of Introduction
 * are freely available. The body container exists but has class "hide-full-text"
 * when not logged in. We still extract what's visible.
 */

import type { PublisherSelectors } from "../types";

export const ieeeSelectors: PublisherSelectors = {
  title: ["h1.document-title", "h1"],
  abstract: ["div.abstract-text"],
  // document-text contains abstract + first paragraph (visible without login)
  body: ["div.document-text", "div.article-text"],
  figures: ["figure", ".figure"],
  references: ["ol.references li", "div.references li"],
};
