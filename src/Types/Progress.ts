import { z } from "zod";

export const progressLevelSchema = z.enum(["request", "stage", "paper", "tool", "provider"]);
export type ProgressLevel = z.infer<typeof progressLevelSchema>;

export const progressStatusSchema = z.enum(["start", "progress", "done", "failed"]);
export type ProgressStatus = z.infer<typeof progressStatusSchema>;

/**
 * What a progress line says, for the client to word in its own language; `message` keeps the English
 * for logs and API readers. Numbers the wording needs travel in `metrics`, an error's text in `error`.
 */
export const progressCodeSchema = z.enum([
  "planning",
  "local_search",
  "online_search",
  "new_papers_search",
  "reranking",
  "evidence",
  "answering",
  "explaining",
  "provider_results",
  "provider_failed",
  "fulltext_extracting",
  "pdf_ocr",
  "step_waiting",
  "step_processing",
  "step_done",
  "step_failed",
  "abstract_only",
  "duplicate",
  "ingested",
  "ingest_failed",
  // Not ingested: the file is no readable PDF (an HTML page, a truncated file).
  "pdf_unreadable",
  "ingest_cancelled",
  "papers_ingested",
  "embedding_done",
  "embedding_failed",
  // Ingested but not all its vectors written: withdrawn, the run cites its abstract.
  "vectors_withdrawn",
  // Degradations: a fallback the run took, said once in the log beside the stage it hit.
  "keyword_only_index_mismatch",
  "query_embedding_failed",
  "vector_search_failed",
  "keyword_search_failed",
  "expanded_vector_search_skipped",
  "reranker_unavailable",
  // Online candidates: no relevance scores, so ranked on journal quality and citations alone.
  "online_reranker_failed",
  "quality_filter_relaxed",
  "quality_filter_removed",
  "no_results_after_relaxation",
  "source_partial_failure",
  "source_failed",
  "source_timed_out",
  "search_deadline",
  "online_quality_relaxed",
  "online_citation_relaxed",
  "online_filters_empty",
  "ocr_all_failed",
  "ocr_fallback",
  "ocr_provider_failed",
  "evidence_rationale_unavailable",
  "evidence_rationale_failed",
  "evidence_rationale_timed_out",
  "answer_truncated",
  // Zotero import / sync / export
  "zotero_items",
  "zotero_changes",
  "zotero_no_pdf",
  "zotero_exported",
  "zotero_matched",
  "zotero_export_failed",
]);
export type ProgressCode = z.infer<typeof progressCodeSchema>;

export const progressEventSchema = z.object({
  level: progressLevelSchema,

  status: progressStatusSchema,
  message: z.string(),
  code: progressCodeSchema.optional(),
  elapsedMs: z.number().optional(),
  error: z.string().optional(),

  stage: z.string().optional(),
  workId: z.string().optional(),
  paperTitle: z.string().optional(),
  paperStep: z.string().optional(),
  toolName: z.string().optional(),
  toolCallId: z.string().optional(),
  provider: z.string().optional(),
  attempt: z.number().optional(),

  metrics: z.record(z.string(), z.unknown()).optional(),
});

export type ProgressEvent = z.infer<typeof progressEventSchema>;

/** A line the client words from its code, with the English kept for logs and API readers. */
export const progressLineSchema = progressEventSchema
  .pick({ message: true, metrics: true, error: true })
  .extend({ code: progressCodeSchema });
export type ProgressLine = z.infer<typeof progressLineSchema>;
