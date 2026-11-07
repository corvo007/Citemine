import { z } from "zod";

/**
 * Why a list-only search's passage bears on the question (docs/plans/2026-10-31-list-only-quick-search.md):
 * a model explains its specific contribution and picks a source span for checking it.
 */
export const evidenceRationaleSchema = z.object({
  /** The run's question aspects this passage addresses. */
  aspects: z.array(z.string()),
  /** The model's call; the interface dims "none" and shows no other grade. */
  relevance: z.enum(["direct", "partial", "none"]),
  /** AI relevance note; absent on older runs, null when missing or its supporting span was rejected. */
  explanation: z.string().nullable().optional(),
  /** The passage's own text for the span the model picked; null when the passage does not hold it. */
  quote: z.string().nullable(),
  /** For a quote from a table's data row, that table's header row. */
  quoteHeader: z.string().nullable(),
  /** The model's free tags for the evidence and who it was studied in, e.g. ["fMRI 实验", "健康受试者"]. */
  studyTags: z.array(z.string()).optional(),
});
export type EvidenceRationale = z.infer<typeof evidenceRationaleSchema>;

/** The planner's retrieval concepts, each with its terms in every language searched. */
export const evidenceConceptsSchema = z.array(z.array(z.string()));
export type EvidenceConcepts = z.infer<typeof evidenceConceptsSchema>;

/** The things the question asks about, as short labels in its language. */
export const questionAspectsSchema = z.array(z.string());

/**
 * Why a list-only run's passages carry no explanation, or not all of them. Saved with the run and sent
 * as `evidence_rationale_notice`, live and when the run is reopened; the client words it from its code.
 */
export const evidenceRationaleNoticeSchema = z.discriminatedUnion("code", [
  /** No summarizer model is chosen, so no passage was explained. */
  z.object({ code: z.literal("evidence_rationale_unavailable"), message: z.string() }),
  z.object({
    code: z.literal("evidence_rationale_failed"),
    message: z.string(),
    /** Passages left without an explanation after their batch's retry. */
    count: z.number().int().positive(),
    /** The first failed batch's error. */
    error: z.string().nullable(),
  }),
]);
export type EvidenceRationaleNotice = z.infer<typeof evidenceRationaleNoticeSchema>;

/** The `evidence_rationale` event: one batch of passages, each under its context id. */
export const evidenceRationaleEventSchema = z.object({
  items: z.array(z.object({ contextId: z.string(), rationale: evidenceRationaleSchema })),
});
