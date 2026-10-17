import { createHash } from "node:crypto";
import { z } from "zod";
import { objectTypeSchema, viewTypeSchema } from "@/Types/Retrieval";
import {
  isExtractionPlaceholder,
  isLikelyHeading,
  isNonEvidenceSection,
  isNonEvidenceSectionHeading,
  isReferenceContent,
  isSubstantiveMediaBody,
  isSubstantiveTextBody,
  stripExtractionMarker,
} from "@/Lib/ChunkFilter";

export const EVIDENCE_POLICY_VERSION = 5;
export const EVIDENCE_BODY_VERSION = 1;
/** Hash these complete files plus both versions at the projection boundary. */
export const EVIDENCE_POLICY_SOURCE_FILES = [
  "src/Lib/EvidenceViewPolicy.ts",
  "src/Lib/ChunkFilter.ts",
  "src/Lib/HtmlParser.ts",
] as const;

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

const bodyReasonSchema = z.enum([
  "exact-text-suffix",
  "normalized-media-suffix",
  "exact-caption",
  "missing-authoritative-view",
  "identity-mismatch",
  "missing-raw-body",
  "body-suffix-mismatch",
  "caption-mismatch",
  "unsupported-view-type",
]);
const eligibilityReasonSchema = z.enum([
  "eligible-structure",
  "excluded-structure",
  "excluded-placeholder",
  "excluded-empty",
  "unknown-view-body",
  "unknown-supplementary-text",
  "unknown-brief-or-heading-text",
  "unknown-brief-media",
]);
const runtimeReasonSchema = z.enum(["text-body", "media-body", "caption", "placeholder-keywords", "legacy-short"]);

export const evidenceViewEvaluationSchema = z.object({
  body: z.string(),
  bodyHash: z.string(),
  bodySource: z.enum(["raw_text", "raw_media", "caption", "view_content"]),
  bodyReason: bodyReasonSchema,
  eligible: z.boolean(),
  reason: eligibilityReasonSchema,
  runtimeEligible: z.boolean(),
  runtimeReason: runtimeReasonSchema,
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

function evaluation(body: string, details: Omit<EvidenceViewEvaluation, "body" | "bodyHash">): EvidenceViewEvaluation {
  const extracted = stripExtractionMarker(body);
  return evidenceViewEvaluationSchema.parse({
    ...details,
    body: extracted,
    bodyHash: createHash("sha256").update(extracted).digest("hex"),
  });
}

function evaluateKnownBody(
  view: EvidencePolicyView,
  row: AuthoritativeEvidenceView,
  body: string,
  bodySource: "raw_text" | "raw_media" | "caption",
  bodyReason: z.infer<typeof bodyReasonSchema>,
): EvidenceViewEvaluation {
  const text = view.objectType === "text";
  const caption = bodySource === "caption" ? null : row.caption;
  const runtimeEligible = text
    ? isSubstantiveTextBody(body, row.title, caption)
    : isSubstantiveMediaBody(body, row.title, caption, view.objectType === "table");
  let eligible = runtimeEligible;
  let reason: z.infer<typeof eligibilityReasonSchema> = runtimeEligible ? "eligible-structure" : "excluded-structure";
  const supplementary = /^(?:Supplementary\s*(?:Materials?|Information)\b|Appendix\b|补充(?:资料|材料|信息)|附录)/i;
  if (text && caption != null && isNonEvidenceSectionHeading(caption)) {
    eligible = false;
    reason = "excluded-structure";
  } else if (text && supplementary.test(stripExtractionMarker(body))) {
    eligible = true;
    reason = "unknown-supplementary-text";
  } else if (isExtractionPlaceholder(body)) {
    reason = "excluded-placeholder";
  } else if (body.trim().length === 0) {
    reason = "excluded-empty";
  } else if (!runtimeEligible && !isNonEvidenceSection(body) && !isReferenceContent(body)) {
    // Length or missing punctuation alone is too weak for a global exclusion.
    if (text && (body.trim().length < 30 || isLikelyHeading(body))) {
      eligible = true;
      reason = "unknown-brief-or-heading-text";
    } else if (!text && body.trim().length < (view.objectType === "table" ? 20 : 30)) {
      eligible = true;
      reason = "unknown-brief-media";
    }
  }
  return evaluation(body, {
    bodySource,
    bodyReason,
    eligible,
    reason,
    runtimeEligible,
    runtimeReason: text ? "text-body" : bodySource === "caption" ? "caption" : "media-body",
  });
}

function fallbackEvaluation(
  view: EvidencePolicyView,
  bodyReason: z.infer<typeof bodyReasonSchema>,
): EvidenceViewEvaluation {
  return evaluation(view.content, {
    bodySource: "view_content",
    bodyReason,
    eligible: view.content.length > 0,
    reason: view.content.length > 0 ? "unknown-view-body" : "excluded-empty",
    runtimeEligible: isLegacyShortViewEligible(view),
    runtimeReason: "legacy-short",
  });
}

/** Structural availability only, never semantic relevance. Unknown index cases survive.
 * runtimeEligible preserves the current single-view postfilter for controlled comparisons.
 * Caption/full-table competition depends on the candidate pool and belongs to the caller. */
export function evaluateEvidenceView(
  view: EvidencePolicyView,
  authoritative?: AuthoritativeEvidenceView,
): EvidenceViewEvaluation {
  if (!matchesAuthoritativeEvidenceView(view, authoritative))
    return fallbackEvaluation(view, authoritative == null ? "missing-authoritative-view" : "identity-mismatch");
  const row = authoritative;
  if (view.viewType === "lexical_text") {
    if (row.body == null) return fallbackEvaluation(view, "missing-raw-body");
    if (view.objectType === "text")
      return row.content.endsWith(row.body)
        ? evaluateKnownBody(view, row, row.body, "raw_text", "exact-text-suffix")
        : fallbackEvaluation(view, "body-suffix-mismatch");
    const normalize = (value: string): string => value.replace(/\s+/g, " ").trim();
    return normalize(row.content).endsWith(normalize(row.body))
      ? evaluateKnownBody(view, row, row.body, "raw_media", "normalized-media-suffix")
      : fallbackEvaluation(view, "body-suffix-mismatch");
  }
  if (view.objectType !== "text") {
    if (view.viewType === "caption_text")
      return row.caption === row.content
        ? evaluateKnownBody(view, row, row.content, "caption", "exact-caption")
        : fallbackEvaluation(view, "caption-mismatch");
    if (view.viewType === "keywords" && row.caption != null && isExtractionPlaceholder(row.caption))
      return evaluation(view.content, {
        bodySource: "view_content",
        bodyReason: "unsupported-view-type",
        eligible: false,
        reason: "excluded-placeholder",
        runtimeEligible: false,
        runtimeReason: "placeholder-keywords",
      });
  }
  return fallbackEvaluation(view, "unsupported-view-type");
}
