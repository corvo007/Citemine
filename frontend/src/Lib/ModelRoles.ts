import { i18n } from "@/Lib/I18n";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import { unconfiguredRolesDetailsSchema, type LlmRoleName } from "@/Types/ModelRoles";

/** Settings → Model roles, where each role's model is chosen. */
export const MODEL_ROLES_SETTINGS_PATH = "/settings?section=roles";

export const ROLE_LABEL_KEYS: Record<LlmRoleName, string> = {
  planner: "settings.rolePlanner",
  answer: "settings.roleAnswer",
  summarizer: "settings.roleSummarizer",
  coordinator: "settings.roleDrCoordinator",
  researcher: "settings.roleDrResearcher",
  evaluator: "settings.roleDrEvaluator",
  writer: "settings.roleDrWriter",
};

const UNCONFIGURED_ROLES_KEY = "settings.rolesMissing";

/**
 * The words for a run the backend refused because roles it calls have no model, naming those roles;
 * null for any other error body.
 */
export function unconfiguredRolesMessage(payload: unknown): UiMessage | null {
  const details = unconfiguredRolesDetailsSchema.safeParse(asRecord(payload).details);
  if (!details.success) return null;
  const names = details.data.unconfiguredRoles.map((role) => i18n.t(ROLE_LABEL_KEYS[role]));
  return { key: UNCONFIGURED_ROLES_KEY, values: { roles: names.join(i18n.t("settings.roleSeparator")) } };
}

/** Whether a shown error is that refusal, which a page answers with a link to the model roles. */
export function isUnconfiguredRolesMessage(message: UiMessage | null): boolean {
  return message != null && typeof message === "object" && message.key === UNCONFIGURED_ROLES_KEY;
}
