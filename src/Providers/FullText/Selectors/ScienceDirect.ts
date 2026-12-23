/**
 * ScienceDirect (Elsevier) HTML selectors
 * Used as fallback when API is not available
 * Verified working as of 2026-03-17
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const sciencedirectSelectors: PublisherSelectors = {
  title: ["h1 span.title-text", "h1.title-text", "h1"],
  abstract: [".abstract.author div", "div.abstract", "[id*='abstract'] div", ".Abstracts .abstract div"],
  body: ["#body", ".Body", "main", "article"],
  figures: ["figure", ".figure", ".Figure"],
  references: ["#bibliography ol li", ".References ol li", "[class*='reference'] ol li"],
};

/**
 * Construct Elsevier image CDN URL from PII and figure locator
 * Pattern: https://ars.els-cdn.com/content/image/{PII}-{locator}_lrg.jpg
 */
export function constructElsevierImageUrl(pii: string, locator: string): string {
  // PII is typically S0092867424000011 format
  const cleanPii = pii.replace(/-/g, "");
  return `https://ars.els-cdn.com/content/image/${cleanPii}-${locator}_lrg.jpg`;
}
