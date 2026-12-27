import { z } from "zod";

export const evidenceReadShape = {
  cursor: z
    .string()
    .min(1)
    .optional()
    .describe(
      "nextCursor from the previous page of the same record; keep the other arguments unchanged. Omit for page 1",
    ),
  maxChars: z.number().int().min(1000).max(16000).optional().describe("Characters per page, 1000–16000 (default 8000)"),
};
export const evidenceReadSchema = z.object(evidenceReadShape);
export type EvidenceRead = z.infer<typeof evidenceReadSchema>;
export const evidenceCursorSchema = z.object({ hash: z.string(), offset: z.number().int().nonnegative() });
