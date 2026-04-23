import { z } from "zod";

export const progressLevelSchema = z.enum(["request", "stage", "paper", "tool", "provider"]);
export type ProgressLevel = z.infer<typeof progressLevelSchema>;

export const progressStatusSchema = z.enum(["start", "progress", "done", "failed"]);
export type ProgressStatus = z.infer<typeof progressStatusSchema>;

export const progressEventSchema = z.object({
  level: progressLevelSchema,

  status: progressStatusSchema,
  message: z.string(),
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
