import type { CandidateEvidence } from "@/Types/Query";
import type { EvidenceRationale } from "@/Types/EvidenceRationale";

/** How few passages an answer still reads when the listing holds fewer direct ones (10-17: 9 of 42 questions went empty on a score cutoff). */
export const MIN_ANSWER_PASSAGES = 3;

export type EvidenceVerdict = EvidenceRationale["relevance"] | "unknown";

export interface AnswerSelection {
  selected: CandidateEvidence[];
  counts: Record<EvidenceVerdict, number>;
  /** No verdict arrived at all, so the whole listing stands in. */
  fallback: boolean;
}

/**
 * What an answer reads from the listed passages: every passage judged direct, in rank order; when they
 * are fewer than the floor, partial ones, then unjudged, then unrelated ones fill it up in rank order.
 * Passages `required` names (those of papers the user cited) are read whatever their verdict, after
 * the rest. Without any verdict the listing is read whole, as before the judgement existed.
 */
export function selectAnswerEvidence(
  listed: readonly CandidateEvidence[],
  verdictOf: (candidate: CandidateEvidence) => EvidenceVerdict,
  required: (candidate: CandidateEvidence) => boolean = () => false,
  floor: number = MIN_ANSWER_PASSAGES,
): AnswerSelection {
  const counts: Record<EvidenceVerdict, number> = { direct: 0, partial: 0, none: 0, unknown: 0 };
  const tiers: Record<EvidenceVerdict, CandidateEvidence[]> = { direct: [], partial: [], unknown: [], none: [] };
  for (const candidate of listed) {
    const verdict = verdictOf(candidate);
    counts[verdict]++;
    tiers[verdict].push(candidate);
  }
  if (counts.unknown === listed.length) return { selected: [...listed], counts, fallback: true };
  const selected = [...tiers.direct];
  for (const tier of [tiers.partial, tiers.unknown, tiers.none]) {
    for (const candidate of tier) {
      if (selected.length >= floor) break;
      selected.push(candidate);
    }
  }
  const chosen = new Set(selected);
  selected.push(...listed.filter((candidate) => required(candidate) && !chosen.has(candidate)));
  return { selected, counts, fallback: false };
}
