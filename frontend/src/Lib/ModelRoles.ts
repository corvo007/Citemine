import type { LlmRoleName } from "@/Types/ModelRoles";

export const ROLE_LABEL_KEYS: Record<LlmRoleName, string> = {
  planner: "settings.rolePlanner",
  answer: "settings.roleAnswer",
  summarizer: "settings.roleSummarizer",
  coordinator: "settings.roleDrCoordinator",
  researcher: "settings.roleDrResearcher",
  evaluator: "settings.roleDrEvaluator",
  writer: "settings.roleDrWriter",
};
