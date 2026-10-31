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
  "summarizer",
  "coordinator",
  "researcher",
  "evaluator",
  "writer",
]);
export type LlmRoleName = z.infer<typeof llmRoleNameSchema>;

/** The error details of a run refused because roles it calls have no model. */
export const unconfiguredRolesDetailsSchema = z.object({ unconfiguredRoles: z.array(llmRoleNameSchema).min(1) });

/** The model entry ID a role is assigned; "" when none is chosen. */
export function roleModelId(assignments: LlmRoleAssignments, role: LlmRoleName): string {
  if (role === "planner" || role === "answer" || role === "summarizer") return assignments[role];
  return assignments.deepResearch[role];
}
