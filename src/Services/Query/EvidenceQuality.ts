import { z } from "zod";
import { sqlite } from "@/DB/Client";
import type { CandidateEvidence } from "@/Types/Query";
import { deduplicateExactTextEvidence } from "@/Lib/Evidence/EvidenceDedup";
import { stripContextPrefix } from "@/Lib/Evidence/ContextPrefix";
import { effectiveScore } from "@/Lib/Evidence/EvidenceScore";
import { isCompleteTableView } from "@/Lib/Evidence/TableEvidence";
import {
  authoritativeEvidenceViewSchema,
  evaluateEvidenceView,
  isLegacyShortViewEligible,
  matchesAuthoritativeEvidenceView,
  type AuthoritativeEvidenceView,
} from "@/Lib/Evidence/EvidenceViewPolicy";

/**
 * Remove chunks that are not useful evidence: empty, too short, or section headings.
 * Text lexical views only check non-empty here so length/placeholder checks run on the
 * authoritative stored body in `filterEvidenceCandidates` (never guessing prefix offsets).
 * Tables use a lower size threshold (table markdown can be terse but still informative).
 * Exported so QueryExecutor can reuse without duplicating the logic.
 */
export function filterShortChunks(candidates: CandidateEvidence[]): CandidateEvidence[] {
  return candidates.filter((c) => {
    if (c.objectType === "text" && c.viewType !== "caption_text") return c.content.length > 0;
    return isLegacyShortViewEligible(c);
  });
}

/** Resolve bodies through the view's actual parent; never infer offsets from punctuation. */
export function readEvidenceBodies(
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
                 THEN json_extract(eo.raw_payload, '$.content') END END AS body,
             w.fulltext_source AS fulltextSource, eo.source_page AS sourcePage, eo.page_num AS chunkIndex,
             (SELECT max(x.page_num) FROM evidence_objects x WHERE x.work_id = rv.work_id) AS lastChunkIndex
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

/** Build source-bound scoring input with the paper title as context.
 * Evidence eligibility, returned content and citation identity remain body-based. */
export function buildRerankerDocuments(candidates: CandidateEvidence[], signal?: AbortSignal): string[] {
  const bodies = readEvidenceBodies(candidates, signal);
  return candidates.map((candidate) => {
    signal?.throwIfAborted();
    const source = bodies.get(candidate.viewId);
    const result = evaluateEvidenceView(candidate, source);
    const title = matchesAuthoritativeEvidenceView(candidate, source) ? source.title?.trim() : undefined;
    // A stored body is the passage itself; a view's content carries the "Title > Section: " header,
    // which would otherwise sit twice in front of a table (10-17 audit).
    const body =
      result.bodySource === "raw_text" || result.bodySource === "raw_media"
        ? result.body
        : stripContextPrefix(candidate.content, title ?? null);
    return title != null && title.length > 0 ? `${title} ${body}` : body;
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
    accepted.filter((c) => isCompleteTableView(c, bodies.get(c.viewId))).map((c) => c.objectId),
  );
  const distinctViews = accepted.filter(
    (c) => !(c.objectType === "table" && c.viewType === "caption_text" && completeTables.has(c.objectId)),
  );
  signal?.throwIfAborted();
  return deduplicateExactTextEvidence(distinctViews, bodies, effectiveScore);
}
