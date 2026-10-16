import { z } from "zod";
import { sqlite } from "@/DB/Client";
import type { CandidateEvidence } from "@/Types/Query";
import { objectTypeSchema, viewTypeSchema } from "@/Types/Retrieval";

// --- Chunk quality filter ---

import {
  isLikelyHeading,
  isNonEvidenceSection,
  isReferenceContent,
  isSubstantiveTextBody,
  stripExtractionMarker,
} from "@/Lib/ChunkFilter";

const MIN_TABLE_CHARS = 20;
/** Minimum body length (after stripping context prefix) for text chunks.
 *  Catches table cell fragments ("TABLE 1.: 21"), orphaned numbers, etc. */
const MIN_TEXT_BODY_CHARS = 30;

/**
 * Strip the contextual prefix ("Paper Title > Section Heading: ") added by buildContextPrefix.
 */
function stripContextPrefix(content: string): string {
  const idx = content.lastIndexOf("> ");
  return idx >= 0 ? content.slice(idx + 2).trimStart() : content;
}

/**
 * Remove chunks that are not useful evidence: empty, too short, or section headings.
 * Tables use a lower size threshold (table markdown can be terse but still informative).
 * Exported so QueryExecutor can reuse without duplicating the logic.
 */
export function filterShortChunks(candidates: CandidateEvidence[]): CandidateEvidence[] {
  return candidates.filter((c) => {
    if (c.content.length === 0) return false;

    // Tables: only filter by minimum size
    if (c.objectType === "table") {
      return c.content.replace(/[\s|.\-:]/g, "").length >= MIN_TABLE_CHARS;
    }

    // caption_text from text regions are almost always section headings
    // (8000+ in a typical library). Table/chart/image captions are kept —
    // they contain useful info like "Figure 3: Dose-response curve...".
    if (c.viewType === "caption_text" && c.objectType === "text") {
      return !isLikelyHeading(c.content);
    }

    // lexical_text: strip contextual prefix then check for heading / reference patterns
    const body = stripContextPrefix(c.content);
    if (body.length < MIN_TEXT_BODY_CHARS) return false;
    if (isLikelyHeading(body)) return false;
    if (isNonEvidenceSection(body)) return false;
    if (isReferenceContent(body)) return false;

    return true;
  });
}

const evidenceBodyRowSchema = z.object({
  viewId: z.string(),
  objectId: z.string(),
  workId: z.string(),
  objectType: objectTypeSchema,
  viewType: viewTypeSchema,
  content: z.string(),
  body: z.string().nullable(),
  title: z.string().nullable(),
  caption: z.string().nullable(),
});
type EvidenceBodyRow = z.infer<typeof evidenceBodyRowSchema>;

/** Resolve bodies through the view's actual parent; never infer offsets from punctuation. */
function readEvidenceBodies(candidates: CandidateEvidence[], signal?: AbortSignal): Map<string, EvidenceBodyRow> {
  const viewIds = [...new Set(candidates.map((c) => c.viewId))];
  const rowsByView = new Map<string, EvidenceBodyRow>();
  for (let i = 0; i < viewIds.length; i += 400) {
    signal?.throwIfAborted();
    const batch = viewIds.slice(i, i + 400);
    const rows = z.array(evidenceBodyRowSchema).parse(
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

function matchesStoredBody(
  candidate: CandidateEvidence,
  row: EvidenceBodyRow | undefined,
): row is EvidenceBodyRow & { body: string } {
  return (
    row != null &&
    row.body != null &&
    candidate.objectType === "text" &&
    candidate.viewType === "lexical_text" &&
    row.objectType === candidate.objectType &&
    row.viewType === candidate.viewType &&
    row.objectId === candidate.objectId &&
    row.workId === candidate.workId &&
    row.content === candidate.content &&
    row.content.endsWith(row.body)
  );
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
    const row = bodies.get(candidate.viewId);
    return matchesStoredBody(candidate, row) ? stripExtractionMarker(row.body) : candidate.content;
  });
}

/**
 * Evaluate text evidence using its stored body and authoritative paper title.
 * Keeps the original candidate, content, IDs, scores and ordering for citation stability.
 * Other view types and unmappable legacy records retain the existing filter policy.
 */
export function filterEvidenceCandidates(candidates: CandidateEvidence[], signal?: AbortSignal): CandidateEvidence[] {
  signal?.throwIfAborted();
  const textCandidates = candidates.filter((c) => c.objectType === "text" && c.viewType === "lexical_text");
  const bodies = readEvidenceBodies(textCandidates, signal);
  const legacyAccepted = new Set(filterShortChunks(candidates));
  return candidates.filter((candidate) => {
    signal?.throwIfAborted();
    const row = bodies.get(candidate.viewId);
    if (!matchesStoredBody(candidate, row)) return legacyAccepted.has(candidate);
    return isSubstantiveTextBody(row.body, row.title, row.caption);
  });
}
