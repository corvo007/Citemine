import type { AskUserResponse } from "@/Types/DrTools";
import { RESEARCH_PLAN_OPTIONS } from "@/Types/ResearchPlan";

export type UserInteractionOutcome = { kind: "answered"; response: AskUserResponse } | { kind: "timeout" };

export type ResearchPlanDecision =
  | { kind: "timeout" }
  | { kind: "proceed"; emptyModify: boolean }
  | { kind: "modify"; feedback: string };

/**
 * Map a plan-checkpoint wait outcome to an explicit decision.
 * Any non-empty user free text (including short Chinese edits like "去掉动物实验") triggers
 * plan modification; a timeout always proceeds with the original plan.
 */
export function classifyResearchPlanDecision(outcome: UserInteractionOutcome): ResearchPlanDecision {
  if (outcome.kind === "timeout") return { kind: "timeout" };
  const feedback = outcome.response.freeText?.trim() ?? "";
  if (feedback.length > 0) return { kind: "modify", feedback };
  const emptyModify = outcome.response.selectedOptions.includes(RESEARCH_PLAN_OPTIONS.modify);
  return { kind: "proceed", emptyModify };
}
