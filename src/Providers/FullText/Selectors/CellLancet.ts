/**
 * Cell Press and The Lancet (cell.com, thelancet.com, Elsevier's own article platform) HTML selectors.
 * The article text is section#bodymatter. Without a selector the generic pass also took the author
 * block, an AI-summary control and the reference preview hidden behind every citation.
 * Verified 2026-10-24 on full-text pages saved from the browser (eClinicalMedicine, Lancet Regional
 * Health – Europe, Lancet Diabetes & Endocrinology, Cell, iScience).
 */

import type { PublisherSelectors } from "@/Providers/FullText/Types";

export const cellLancetSelectors: PublisherSelectors = {
  title: ["h1[property='name']", "h1"],
  abstract: ["#abstracts"],
  body: ["section#bodymatter", "main", "article"],
  figures: ["figure"],
  references: ["#references li"],
};
