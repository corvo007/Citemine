import { z } from "zod";

export const evidenceReadShape = {
  cursor: z.string().min(1).optional(),
  maxChars: z.number().int().min(1000).max(16000).optional(),
};
export const evidenceReadSchema = z.object(evidenceReadShape);
export type EvidenceRead = z.infer<typeof evidenceReadSchema>;
export const evidenceCursorSchema = z.object({ hash: z.string(), offset: z.number().int().nonnegative() });
