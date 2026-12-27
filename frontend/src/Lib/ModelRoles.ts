import type { LlmProviderConfig, LlmRoleAssignments } from "@/Lib/Api/Types";
import { roleModelId, type LlmRoleName } from "@/Types/ModelRoles";

export const ROLE_LABEL_KEYS: Record<LlmRoleName, string> = {
  planner: "settings.rolePlanner",
  answer: "settings.roleAnswer",
  judge: "settings.roleJudge",
  summarizer: "settings.roleSummarizer",
  coordinator: "settings.roleDrCoordinator",
  researcher: "settings.roleDrResearcher",
  evaluator: "settings.roleDrEvaluator",
  writer: "settings.roleDrWriter",
};

/** The roles a quick search or Deep Research cannot start without; the judge and the summarizer are optional. */
const REQUIRED_ROLES: LlmRoleName[] = ["planner", "answer", "coordinator", "researcher", "evaluator", "writer"];

/** Required roles with no usable model — none chosen, or one on a disabled service — as the run-start check sees them. */
export function rolesWithoutUsableModel(providers: LlmProviderConfig[], roles: LlmRoleAssignments): LlmRoleName[] {
  const usable = new Set(
    providers.filter((provider) => provider.enabled !== false).flatMap((provider) => provider.models.map((m) => m.id)),
  );
  return REQUIRED_ROLES.filter((role) => !usable.has(roleModelId(roles, role)));
}
