import { z } from "zod";
import { objectTypeSchema, viewTypeSchema } from "@/Types/Retrieval";
import {
  isExtractionPlaceholder,
  isLikelyHeading,
  isNonEvidenceSection,
  isReferenceContent,
  isSubstantiveMediaBody,
  isSubstantiveTextBody,
  stripExtractionMarker,
} from "@/Lib/ChunkFilter";

export const evidencePolicyViewSchema = z.object({
  viewId: z.string(),
  objectId: z.string(),
  workId: z.string(),
  objectType: objectTypeSchema,
  viewType: viewTypeSchema,
  content: z.string(),
  caption: z.string().nullable(),
});
export type EvidencePolicyView = z.infer<typeof evidencePolicyViewSchema>;

export const authoritativeEvidenceViewSchema = evidencePolicyViewSchema.extend({
  body: z.string().nullable(),
  title: z.string().nullable(),
});
export type AuthoritativeEvidenceView = z.infer<typeof authoritativeEvidenceViewSchema>;

export const evidenceViewEvaluationSchema = z.object({
  body: z.string(),
  bodySource: z.enum(["raw_text", "raw_media", "caption", "view_content"]),
  runtimeEligible: z.boolean(),
});
export type EvidenceViewEvaluation = z.infer<typeof evidenceViewEvaluationSchema>;

/** Preserve the pre-existing first-stage filter, including its prefix heuristic. */
export function isLegacyShortViewEligible(view: EvidencePolicyView): boolean {
  if (view.content.length === 0) return false;
  if (view.objectType !== "text")
    return isSubstantiveMediaBody(view.content, null, view.caption, view.objectType === "table");
  if (view.viewType === "caption_text") return !isLikelyHeading(view.content);
  const idx = view.content.lastIndexOf("> ");
  const body = idx >= 0 ? view.content.slice(idx + 2).trimStart() : view.content;
  return (
    body.length >= 30 &&
    !isExtractionPlaceholder(body) &&
    !isLikelyHeading(body) &&
    !isNonEvidenceSection(body) &&
    !isReferenceContent(body)
  );
}

export function matchesAuthoritativeEvidenceView(
  view: EvidencePolicyView,
  row: AuthoritativeEvidenceView | undefined,
): row is AuthoritativeEvidenceView {
  return (
    row != null &&
    row.viewId === view.viewId &&
    row.objectId === view.objectId &&
    row.workId === view.workId &&
    row.objectType === view.objectType &&
    row.viewType === view.viewType &&
    row.content === view.content
  );
}

function evaluation(
  body: string,
  bodySource: EvidenceViewEvaluation["bodySource"],
  runtimeEligible: boolean,
): EvidenceViewEvaluation {
  return evidenceViewEvaluationSchema.parse({ body: stripExtractionMarker(body), bodySource, runtimeEligible });
}

function evaluateKnownBody(
  view: EvidencePolicyView,
  row: AuthoritativeEvidenceView,
  body: string,
  bodySource: "raw_text" | "raw_media" | "caption",
): EvidenceViewEvaluation {
  const caption = bodySource === "caption" ? null : row.caption;
  const runtimeEligible =
    view.objectType === "text"
      ? isSubstantiveTextBody(body, row.title, caption)
      : isSubstantiveMediaBody(body, row.title, caption, view.objectType === "table");
  return evaluation(body, bodySource, runtimeEligible);
}

function fallbackEvaluation(view: EvidencePolicyView): EvidenceViewEvaluation {
  return evaluation(view.content, "view_content", isLegacyShortViewEligible(view));
}

/** Structural availability only, never semantic relevance. Views whose stored body cannot be
 * mapped keep the single-view filter. Caption/full-table competition depends on the candidate
 * pool and belongs to the caller. */
export function evaluateEvidenceView(
  view: EvidencePolicyView,
  authoritative?: AuthoritativeEvidenceView,
): EvidenceViewEvaluation {
  if (!matchesAuthoritativeEvidenceView(view, authoritative)) return fallbackEvaluation(view);
  const row = authoritative;
  if (view.viewType === "lexical_text") {
    if (row.body == null) return fallbackEvaluation(view);
    if (view.objectType === "text")
      return row.content.endsWith(row.body)
        ? evaluateKnownBody(view, row, row.body, "raw_text")
        : fallbackEvaluation(view);
    const normalize = (value: string): string => value.replace(/\s+/g, " ").trim();
    return normalize(row.content).endsWith(normalize(row.body))
      ? evaluateKnownBody(view, row, row.body, "raw_media")
      : fallbackEvaluation(view);
  }
  if (view.objectType !== "text") {
    if (view.viewType === "caption_text")
      return row.caption === row.content
        ? evaluateKnownBody(view, row, row.content, "caption")
        : fallbackEvaluation(view);
    if (view.viewType === "keywords" && row.caption != null && isExtractionPlaceholder(row.caption))
      return evaluation(view.content, "view_content", false);
  }
  return fallbackEvaluation(view);
}
