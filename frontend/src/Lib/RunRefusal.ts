import { i18n } from "@/Lib/I18n";
import type { UiMessage } from "@/Lib/I18n/Message";
import { ROLE_LABEL_KEYS } from "@/Lib/ModelRoles";
import { asRecord } from "@/Lib/Records";
import { isSettingsSection, SECTION_LABEL_KEYS, type SettingsSection } from "@/Lib/SettingsSections";
import { preflightRefusalDetailsSchema, type PreflightProblem } from "@/Types/Preflight";

const RUN_REFUSED_KEY = "settings.runRefused";

/** Where each missing setting is fixed. */
function sectionOf(problem: PreflightProblem): SettingsSection {
  switch (problem.kind) {
    case "rolesWithoutModel":
      return "roles";
    case "roleServiceIncomplete":
    case "roleServiceDisabled":
    case "noLlmService":
      return "providers";
    case "serviceUnconfigured":
    case "serviceDown":
      return problem.service;
    case "noneEnabled":
      return problem.list === "ocr" ? "ingestion" : "search";
  }
}

const NONE_ENABLED_KEYS: Record<Extract<PreflightProblem, { kind: "noneEnabled" }>["list"], string> = {
  search: "settings.refusalNoSearch",
  download: "settings.refusalNoDownload",
  pdfSource: "settings.refusalNoPdfSource",
  fullText: "settings.refusalNoFullText",
  ocr: "settings.refusalNoOcr",
};

function lineOf(problem: PreflightProblem): string {
  const t = (key: string, values?: Record<string, string>) => i18n.t(key, values);
  switch (problem.kind) {
    case "rolesWithoutModel":
      return t("settings.refusalRoles", {
        roles: problem.roles.map((role) => t(ROLE_LABEL_KEYS[role])).join(t("settings.roleSeparator")),
      });
    case "roleServiceIncomplete":
      return t("settings.refusalRoleService", { role: t(ROLE_LABEL_KEYS[problem.role]) });
    case "roleServiceDisabled":
      return t("settings.refusalRoleServiceDisabled", { role: t(ROLE_LABEL_KEYS[problem.role]), service: problem.service });
    case "noLlmService":
      return t("settings.refusalNoLlmService");
    case "serviceUnconfigured":
      return t("settings.refusalServiceUnconfigured", { service: t(SECTION_LABEL_KEYS[problem.service]) });
    case "serviceDown":
      return t("settings.refusalServiceDown", { service: t(SECTION_LABEL_KEYS[problem.service]), reason: problem.reason });
    case "noneEnabled":
      return t(NONE_ENABLED_KEYS[problem.list]);
  }
}

/**
 * The words for a run the backend refused before it started — one line per missing setting, and
 * the section that fixes the first as the place to go — or null for any other error body.
 */
export function runRefusalMessage(payload: unknown): UiMessage | null {
  const details = preflightRefusalDetailsSchema.safeParse(asRecord(payload).details);
  const first = details.success ? details.data.problems[0] : undefined;
  if (!details.success || first == null) return null;
  const problems = details.data.problems.map((problem) => `· ${lineOf(problem)}`).join("\n");
  return { key: RUN_REFUSED_KEY, values: { problems, section: sectionOf(first) } };
}

/** The settings section a shown refusal points at; null when the message is not such a refusal. */
export function runRefusalSection(message: UiMessage | null): SettingsSection | null {
  if (message == null || typeof message !== "object" || message.key !== RUN_REFUSED_KEY) return null;
  const section = message.values?.section;
  return isSettingsSection(section) ? section : null;
}
