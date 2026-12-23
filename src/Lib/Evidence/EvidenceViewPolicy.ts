import { z } from "zod";
import { objectTypeSchema, viewTypeSchema } from "@/Types/Retrieval";
import {
  isExtractionPlaceholder,
  isLikelyHeading,
  isSubstantiveMediaBody,
  isSubstantiveTextBody,
  stripExtractionMarker,
} from "@/Lib/Evidence/ChunkFilter";
import { isLikelyNonEvidence, UNKNOWN_PLACEMENT } from "@/Lib/Evidence/EvidenceClassifier";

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
  /** Where the chunk sits in its paper, for the evidence classifier (works.fulltext_source, page, chunk order). */
  fulltextSource: z.string().nullable(),
  sourcePage: z.number().nullable(),
  chunkIndex: z.number().nullable(),
  lastChunkIndex: z.number().nullable(),
});
export type AuthoritativeEvidenceView = z.infer<typeof authoritativeEvidenceViewSchema>;

export const evidenceViewEvaluationSchema = z.object({
  body: z.string(),
  bodySource: z.enum(["raw_text", "raw_media", "caption", "view_content"]),
  runtimeEligible: z.boolean(),
});
export type EvidenceViewEvaluation = z.infer<typeof evidenceViewEvaluationSchema>;

/**
 * A text view's body after its "Title > Section: " context prefix, when the authoritative stored
 * body is unavailable. Matches the known caption boundary rather than `lastIndexOf("> ")`, which
 * truncates scientific comparisons inside the body (e.g. `p > 0.05`, `n > 10 particles`).
 */
function legacyTextBody(view: EvidencePolicyView): string {
  const caption = view.caption?.replace(/\s+/gu, " ").trim() ?? "";
  if (caption.length > 0) {
    const marker = ` > ${caption}: `;
    const markerIdx = view.content.indexOf(marker);
    if (markerIdx >= 0) return view.content.slice(markerIdx + marker.length).trimStart();
    const startMarker = `${caption}: `;
    if (view.content.startsWith(startMarker)) return view.content.slice(startMarker.length).trimStart();
  }
  return view.content;
}

/**
 * First-stage filter on the displayed view. For text it keeps only the binary invariants; whether text is
 * evidence is decided once, on the stored body, by the classifier (evaluateEvidenceView). Deciding it here too
 * would drop text on less information before the authoritative check sees it.
 */
export function isLegacyShortViewEligible(view: EvidencePolicyView): boolean {
  if (view.content.length === 0) return false;
  if (view.objectType !== "text")
    return isSubstantiveMediaBody(view.content, null, view.caption, view.objectType === "table");
  if (view.viewType === "caption_text") return !isLikelyHeading(view.content);
  const body = legacyTextBody(view);
  return body.length >= 30 && !isExtractionPlaceholder(body);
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
      ? isSubstantiveTextBody(body, row.title, {
          fulltextSource: row.fulltextSource,
          sourcePage: row.sourcePage,
          chunkIndex: row.chunkIndex,
          lastChunkIndex: row.lastChunkIndex,
          section: caption,
        })
      : isSubstantiveMediaBody(body, row.title, caption, view.objectType === "table");
  return evaluation(body, bodySource, runtimeEligible);
}

/** Unmappable views: the invariants, and for text lexical views the classifier on the displayed body alone. */
function fallbackEvaluation(view: EvidencePolicyView): EvidenceViewEvaluation {
  const eligible =
    isLegacyShortViewEligible(view) &&
    !(
      view.objectType === "text" &&
      view.viewType === "lexical_text" &&
      isLikelyNonEvidence(legacyTextBody(view), { ...UNKNOWN_PLACEMENT, section: view.caption })
    );
  return evaluation(view.content, "view_content", eligible);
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
