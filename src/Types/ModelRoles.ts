import { z } from "zod";
import type { LlmRoleAssignments } from "@/Types/Settings";

/**
 * The model roles, by the names Settings → Model roles and the start-time check use. Each role has a
 * model of its own or none: nothing falls back to another role's model. Kept free of backend imports
 * so the client can use it too.
 */
export const llmRoleNameSchema = z.enum([
  "planner",
  "answer",
  "judge",
  "summarizer",
  "coordinator",
  "researcher",
  "evaluator",
  "writer",
]);
export type LlmRoleName = z.infer<typeof llmRoleNameSchema>;

/** The model entry ID a role is assigned; "" when none is chosen. */
export function roleModelId(assignments: LlmRoleAssignments, role: LlmRoleName): string {
  if (role === "planner" || role === "answer" || role === "judge" || role === "summarizer") return assignments[role];
  return assignments.deepResearch[role];
}
