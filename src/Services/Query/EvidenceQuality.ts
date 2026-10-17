import { z } from "zod";
import { sqlite } from "@/DB/Client";
import type { CandidateEvidence } from "@/Types/Query";
import { deduplicateExactTextEvidence } from "@/Lib/EvidenceDedup";
import { effectiveScore } from "@/Services/Query/Evidence";
import {
  authoritativeEvidenceViewSchema,
  evaluateEvidenceView,
  isLegacyShortViewEligible,
  matchesAuthoritativeEvidenceView,
  type AuthoritativeEvidenceView,
} from "@/Lib/EvidenceViewPolicy";

/**
 * Remove chunks that are not useful evidence: empty, too short, or section headings.
 * Tables use a lower size threshold (table markdown can be terse but still informative).
 * Exported so QueryExecutor can reuse without duplicating the logic.
 */
export function filterShortChunks(candidates: CandidateEvidence[]): CandidateEvidence[] {
  return candidates.filter(isLegacyShortViewEligible);
}

/** Resolve bodies through the view's actual parent; never infer offsets from punctuation. */
function readEvidenceBodies(
  candidates: CandidateEvidence[],
  signal?: AbortSignal,
): Map<string, AuthoritativeEvidenceView> {
  const viewIds = [...new Set(candidates.map((c) => c.viewId))];
  const rowsByView = new Map<string, AuthoritativeEvidenceView>();
  for (let i = 0; i < viewIds.length; i += 400) {
    signal?.throwIfAborted();
    const batch = viewIds.slice(i, i + 400);
    const rows = z.array(authoritativeEvidenceViewSchema).parse(
      sqlite
        .prepare(
          `
      SELECT rv.id AS viewId, rv.object_id AS objectId, rv.work_id AS workId,
             COALESCE(rv.object_type, eo.object_type) AS objectType, rv.view_type AS viewType,
             rv.content, w.title, eo.caption,
             CASE WHEN json_valid(eo.raw_payload) THEN
               CASE WHEN json_type(eo.raw_payload, '$.content') = 'text'
                 THEN json_extract(eo.raw_payload, '$.content') END END AS body
      FROM retrieval_views rv
      JOIN evidence_objects eo ON eo.id = rv.object_id AND eo.work_id = rv.work_id
      JOIN works w ON w.id = rv.work_id
      WHERE rv.id IN (${batch.map(() => "?").join(",")})
    `,
        )
        .all(...batch),
    );
    for (const row of rows) rowsByView.set(row.viewId, row);
  }
  return rowsByView;
}

/** Score the evidence itself; repeated paper titles must not stand in for passage relevance.
 * The returned candidate content and citation identity remain unchanged. */
export function buildRerankerDocuments(candidates: CandidateEvidence[], signal?: AbortSignal): string[] {
  const bodies = readEvidenceBodies(
    candidates.filter((c) => c.objectType === "text" && c.viewType === "lexical_text"),
    signal,
  );
  return candidates.map((candidate) => {
    signal?.throwIfAborted();
    const result = evaluateEvidenceView(candidate, bodies.get(candidate.viewId));
    return result.bodySource === "raw_text" ? result.body : candidate.content;
  });
}

/**
 * Evaluate each view's actual evidence using stored bodies and authoritative titles.
 * Keeps the original candidate, content, IDs, scores and ordering for citation stability.
 * A parent table's data must not validate a caption-only result. Unmappable records
 * retain the existing conservative policy without guessing a context-prefix boundary.
 */
export function filterEvidenceCandidates(candidates: CandidateEvidence[], signal?: AbortSignal): CandidateEvidence[] {
  signal?.throwIfAborted();
  const bodies = readEvidenceBodies(candidates, signal);
  const accepted = candidates.filter((candidate) => {
    signal?.throwIfAborted();
    return evaluateEvidenceView(candidate, bodies.get(candidate.viewId)).runtimeEligible;
  });
  // When the full table is already a candidate and includes its caption, the
  // independent caption adds no evidence. Keep all text/data in the full view.
  const completeTables = new Set(
    accepted
      .filter((c) => {
        const row = bodies.get(c.viewId);
        return (
          c.objectType === "table" &&
          c.viewType === "lexical_text" &&
          matchesAuthoritativeEvidenceView(c, row) &&
          row.body != null &&
          row.caption != null &&
          row.body !== row.caption &&
          c.content.includes(row.caption) &&
          row.content.replace(/\s+/g, " ").trim().endsWith(row.body.replace(/\s+/g, " ").trim())
        );
      })
      .map((c) => c.objectId),
  );
  const distinctViews = accepted.filter(
    (c) => !(c.objectType === "table" && c.viewType === "caption_text" && completeTables.has(c.objectId)),
  );
  signal?.throwIfAborted();
  return deduplicateExactTextEvidence(distinctViews, bodies, effectiveScore);
}
