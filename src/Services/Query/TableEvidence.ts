import { z } from "zod";
import { sqlite } from "@/DB/Client";
import type { CandidateEvidence } from "@/Types/Query";
import { completeTableViewSchema, resolveTableCaption, type CompleteTableView } from "@/Lib/Evidence/TableEvidence";
import { readEvidenceBodies } from "@/Services/Query/EvidenceQuality";

/** Complete a recalled table before scoring; callers then deduplicate by object. */
export function completeTableEvidence(candidates: CandidateEvidence[], signal?: AbortSignal): CandidateEvidence[] {
  signal?.throwIfAborted();
  const captions = candidates.filter((c) => c.objectType === "table" && c.viewType === "caption_text");
  if (captions.length === 0) return candidates;
  const originals = readEvidenceBodies(captions, signal);
  const objectIds = [...new Set(captions.map((c) => c.objectId))];
  const tables = new Map<string, CompleteTableView[]>();
  for (let i = 0; i < objectIds.length; i += 400) {
    signal?.throwIfAborted();
    const batch = objectIds.slice(i, i + 400);
    const rows = z.array(completeTableViewSchema).parse(
      sqlite
        .prepare(
          `SELECT rv.id AS viewId, rv.object_id AS objectId, rv.work_id AS workId,
                  rv.object_type AS objectType, rv.view_type AS viewType,
                  rv.content, rv.page_num AS pageNum, w.title, w.source_mode AS sourceMode, eo.caption,
                  CASE WHEN json_valid(eo.raw_payload) THEN
                    CASE WHEN json_type(eo.raw_payload, '$.content') = 'text'
                      THEN json_extract(eo.raw_payload, '$.content') END END AS body,
                  w.fulltext_source AS fulltextSource, eo.source_page AS sourcePage, eo.page_num AS chunkIndex,
                  (SELECT max(x.page_num) FROM evidence_objects x WHERE x.work_id = rv.work_id) AS lastChunkIndex
           FROM retrieval_views rv
           JOIN evidence_objects eo ON eo.id = rv.object_id AND eo.work_id = rv.work_id
           JOIN works w ON w.id = rv.work_id
           WHERE rv.object_id IN (${batch.map(() => "?").join(",")})
             AND rv.object_type = 'table' AND eo.object_type = 'table'
             AND rv.view_type = 'lexical_text'`,
        )
        .all(...batch),
    );
    for (const row of rows) {
      const group = tables.get(row.objectId) ?? [];
      group.push(row);
      tables.set(row.objectId, group);
    }
  }
  return candidates.map((candidate) => {
    signal?.throwIfAborted();
    return resolveTableCaption(candidate, originals.get(candidate.viewId), tables.get(candidate.objectId) ?? []);
  });
}
