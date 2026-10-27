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
