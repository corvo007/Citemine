import {
  evaluateEvidenceView,
  type AuthoritativeEvidenceView,
  type EvidencePolicyView,
} from "@/Lib/Evidence/EvidenceViewPolicy";

/** Collapse identical authoritative text within one work, preserving the winning citation.
 * Unknown identities, media, and different bodies remain separate. Ties retain input order. */
export function deduplicateExactTextEvidence<T extends EvidencePolicyView>(
  candidates: T[],
  bodies: ReadonlyMap<string, AuthoritativeEvidenceView>,
  score: (candidate: T) => number,
): T[] {
  const selected = new Set<number>();
  const best = new Map<string, { candidate: T; index: number }>();
  for (const [index, candidate] of candidates.entries()) {
    const body = evaluateEvidenceView(candidate, bodies.get(candidate.viewId));
    if (body.bodySource !== "raw_text" || body.body.length === 0) {
      selected.add(index);
      continue;
    }
    const key = JSON.stringify([candidate.workId, body.body]);
    const previous = best.get(key);
    if (previous == null || score(candidate) > score(previous.candidate)) {
      if (previous != null) selected.delete(previous.index);
      best.set(key, { candidate, index });
      selected.add(index);
    }
  }
  return candidates.filter((_, index) => selected.has(index));
}
