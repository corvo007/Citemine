/**
 * Which of a list-only run's aspects the cards leave out. An aspect nearly every relevant passage gives
 * tells them apart no better than none (a one-aspect question's always is), so it is named once above the
 * list and the cards mark the passages that do not give it instead
 * (docs/research/2026-11-01-evidence-aspect-decomposition.md §6.1).
 */

import type { EvidenceRationale } from "@/Types/EvidenceRationale";

/** Share of the relevant explained passages an aspect must be on to count as given by nearly every one. */
const SHARED_SHARE = 0.9;
/** Fewer relevant explained passages than this say nothing yet about how an aspect is spread. */
const MIN_PASSAGES = 5;

/** The aspects on at least 90% of the passages explained so far that the model did not find unrelated. */
export function sharedAspects(aspects: readonly string[], rationales: readonly EvidenceRationale[]): string[] {
  const relevant = rationales.filter((rationale) => rationale.relevance !== "none");
  if (relevant.length < MIN_PASSAGES) return [];
  return aspects.filter(
    (aspect) =>
      relevant.filter((rationale) => rationale.aspects.includes(aspect)).length >= SHARED_SHARE * relevant.length,
  );
}
