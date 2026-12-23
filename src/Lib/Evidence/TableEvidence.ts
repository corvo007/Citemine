import { z } from "zod";
import { candidateEvidenceSchema, type CandidateEvidence } from "@/Types/Query";
import { sourceModeSchema } from "@/Types/Retrieval";
import {
  authoritativeEvidenceViewSchema,
  evaluateEvidenceView,
  isLegacyShortViewEligible,
  matchesAuthoritativeEvidenceView,
  type AuthoritativeEvidenceView,
  type EvidencePolicyView,
} from "@/Lib/Evidence/EvidenceViewPolicy";

export const completeTableViewSchema = authoritativeEvidenceViewSchema.extend({
  pageNum: z.number().nullable(),
  sourceMode: sourceModeSchema,
});
export type CompleteTableView = z.infer<typeof completeTableViewSchema>;

/** The stored table must contain its caption and its full authoritative body. */
export function isCompleteTableView(view: EvidencePolicyView, row: AuthoritativeEvidenceView | undefined): boolean {
  return (
    view.objectType === "table" &&
    view.viewType === "lexical_text" &&
    matchesAuthoritativeEvidenceView(view, row) &&
    row.body != null &&
    row.caption != null &&
    row.body !== row.caption &&
    view.content.includes(row.caption) &&
    view.content.replace(/\s+/g, " ").trim().endsWith(row.body.replace(/\s+/g, " ").trim())
  );
}

/** Replace a caption only when one complete, usable view proves its provenance. */
export function resolveTableCaption(
  candidate: CandidateEvidence,
  original: AuthoritativeEvidenceView | undefined,
  tables: readonly CompleteTableView[],
): CandidateEvidence {
  if (
    candidate.objectType !== "table" ||
    candidate.viewType !== "caption_text" ||
    !matchesAuthoritativeEvidenceView(candidate, original) ||
    original.caption !== candidate.content
  )
    return candidate;
  const matching = tables.filter((row) => row.objectId === candidate.objectId && row.workId === candidate.workId);
  const table = matching[0];
  if (table === undefined || matching.length !== 1) return candidate;
  if (
    !isCompleteTableView(table, table) ||
    table.body?.replace(/\s+/g, " ").trim() === table.caption?.replace(/\s+/g, " ").trim() ||
    !isLegacyShortViewEligible(table) ||
    !evaluateEvidenceView(table, table).runtimeEligible
  )
    return candidate;
  return candidateEvidenceSchema.parse({
    ...candidate,
    viewId: table.viewId,
    viewType: table.viewType,
    content: table.content,
    pageNum: table.pageNum,
    caption: table.caption,
    sourceMode: table.sourceMode,
    rerankScore: null,
  });
}
