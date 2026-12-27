import { i18n } from "@/Lib/I18n";
import type { UiMessage } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import { validationDetailsSchema, type ValidationIssue } from "@/Types/Validation";

/** Schema field names whose settings label is under another key, or is the same in both languages. */
const LABEL_KEYS: Record<string, string> = {
  overFetchMultiplier: "settings.overFetch",
  acquisitionMode: "settings.acquisition",
  maxCoordinatorSteps: "settings.coordinatorSteps",
  maxWriterSteps: "settings.writerSteps",
  maxEvaluatorSteps: "settings.evaluatorSteps",
  maxReviewerSteps: "settings.reviewerSteps",
  maxParallelAgents: "settings.parallelAgents",
  secretKey: "settings.easyScholarSecret",
  confidenceThreshold: "settings.confidence",
  zoteroPath: "settings.zoteroHostPath",
  citeminePath: "settings.zoteroCiteminePath",
};
const PLAIN_LABELS: Record<string, string> = {
  rrfK: "RRF K",
  baseUrl: "Base URL",
  apiHost: "API Host",
  apiKey: "API Key",
  apiUrl: "API URL",
  token: "Token",
};

/** The settings label of the field an issue is about: its last named path segment. */
function fieldLabel(path: string): string {
  const name = path.split(".").filter((segment) => !/^\d+$/.test(segment)).at(-1) ?? path;
  const key = LABEL_KEYS[name] ?? `settings.${name}`;
  return PLAIN_LABELS[name] ?? (i18n.exists(key) ? i18n.t(key) : name);
}

function reason(issue: ValidationIssue): string {
  const t = (key: string, values?: Record<string, number>) => i18n.t(key, values);
  if (issue.code === "too_small" && issue.minimum != null) {
    if (issue.origin === "string") return issue.minimum <= 1 ? t("settings.ruleNotEmpty") : t("settings.ruleMinLength", { n: issue.minimum });
    if (issue.origin === "number") return t(issue.inclusive === false ? "settings.ruleAbove" : "settings.ruleAtLeast", { n: issue.minimum });
  }
  if (issue.code === "too_big" && issue.maximum != null && issue.origin === "number") {
    return t(issue.inclusive === false ? "settings.ruleBelow" : "settings.ruleAtMost", { n: issue.maximum });
  }
  if (issue.code === "invalid_type" && issue.expected === "int") return t("settings.ruleInteger");
  if (issue.code === "invalid_type" && issue.expected === "number") return t("settings.ruleNumber");
  if (issue.code === "invalid_format" && issue.format === "url") return t("settings.ruleHttpUrl");
  if (issue.code === "invalid_format" && issue.format === "email") return t("settings.ruleEmail");
  return issue.message;
}

/**
 * The words for a request the backend refused as invalid (422), one line per field, named by its
 * settings label in the interface language; null for any other error body.
 */
export function validationMessage(payload: unknown): UiMessage | null {
  const details = validationDetailsSchema.safeParse(asRecord(payload).details);
  if (!details.success) return null;
  const lines = details.data.issues
    .map((issue) => `· ${i18n.t("settings.invalidField", { field: fieldLabel(issue.path), reason: reason(issue) })}`)
    .join("\n");
  return { key: "settings.invalidFields", values: { lines } };
}
