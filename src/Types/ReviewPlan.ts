/**
 * The fixed todo plans the reviewer and the revision agent start from, plus the structured
 * RevisionPlan contract handed from Step 1 (revision planner) to Step 2 (per-section workers).
 * The English descriptions are what the model reads; the page words these items in its own
 * language by id and description.
 */
import { z } from "zod";

export const REVIEW_DIMENSIONS = [
  { id: "D1", description: "D1 Synthesis quality" },
  { id: "D2", description: "D2 Balance and bias" },
  { id: "D3", description: "D3 Accuracy and hedging" },
  { id: "D4", description: "D4 Citation integrity" },
  { id: "D5", description: "D5 Writing quality" },
] as const;

export const DISPOSITIONS_ITEM_ID = "dispositions";
const DISPOSITIONS_ITEM_PREFIX = "One disposition for each required issue: ";

export function dispositionsItemDescription(issueIds: readonly string[]): string {
  return `${DISPOSITIONS_ITEM_PREFIX}${issueIds.join(", ")}`;
}

/** The issue ids a dispositions item lists; null for any other item. */
export function dispositionsItemIssueIds(item: { id: string; description: string }): string | null {
  if (item.id !== DISPOSITIONS_ITEM_ID || !item.description.startsWith(DISPOSITIONS_ITEM_PREFIX)) return null;
  return item.description.slice(DISPOSITIONS_ITEM_PREFIX.length);
}

export const revisionDispositionSchema = z.object({
  issueId: z.string().min(1),
  status: z.enum(["accepted", "rejected", "unresolved"]),
  rationale: z.string().min(1),
  requiresEdit: z.boolean(),
  targetSections: z.array(z.string()).default([]),
});
export type RevisionDisposition = z.infer<typeof revisionDispositionSchema>;

export const allowedBlockRemovalSchema = z.enum(["table", "figure", "box"]);
export type AllowedBlockRemoval = z.infer<typeof allowedBlockRemovalSchema>;

export const sectionEditTaskSchema = z.object({
  sectionIndex: z.number().int().nonnegative().optional(),
  sectionTitle: z.string().min(1),
  issueIds: z.array(z.string().min(1)).default([]),
  instructions: z.string().min(1),
  allowedBlockRemovals: z.array(allowedBlockRemovalSchema).default([]),
});
export type SectionEditTask = z.infer<typeof sectionEditTaskSchema>;

export const revisionPlanSchema = z.object({
  dispositions: z.array(revisionDispositionSchema),
  sectionTasks: z.array(sectionEditTaskSchema).default([]),
});
export type RevisionPlan = z.infer<typeof revisionPlanSchema>;
