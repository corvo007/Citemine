import { BadRequestError } from "@/Lib/ApiError";
import {
  reviewDimensionOutputSchema,
  revisionDispositionsOutputSchema,
  type ReviewIssue,
  type RevisionDisposition,
} from "@/Types/DeepResearch";
import { parseLlmArgs } from "@/Lib/LlmHelpers";
import type { TodoItem } from "./TodoState";

/** Fixed reviewer plan: one structured result per rubric dimension. */
export const REVIEW_DIMENSIONS = [
  { id: "D1", description: "D1 Synthesis quality" },
  { id: "D2", description: "D2 Balance and bias" },
  { id: "D3", description: "D3 Accuracy and hedging" },
  { id: "D4", description: "D4 Citation integrity" },
  { id: "D5", description: "D5 Writing quality" },
] as const;

export type ReviewDimension = (typeof REVIEW_DIMENSIONS)[number]["id"];

export interface NumberedReviewIssue extends ReviewIssue {
  id: string;
  dimension: ReviewDimension;
}

export interface CollectedReview {
  scores: Record<ReviewDimension, number>;
  issues: NumberedReviewIssue[];
  missingDimensions: ReviewDimension[];
}

export const DISPOSITIONS_ITEM_ID = "dispositions";

export function parseReviewDimensionOutput(output: Record<string, unknown>): Record<string, unknown> {
  return parseLlmArgs(reviewDimensionOutputSchema, output);
}

/** Read the reviewer's per-dimension todo outputs. A dimension never submitted keeps score 1 and no issues. */
export function collectReviewIssues(items: TodoItem[]): CollectedReview {
  const scores: Record<ReviewDimension, number> = { D1: 1, D2: 1, D3: 1, D4: 1, D5: 1 };
  const issues: NumberedReviewIssue[] = [];
  const missingDimensions: ReviewDimension[] = [];
  for (const { id: dimension } of REVIEW_DIMENSIONS) {
    const item = items.find((candidate) => candidate.id === dimension);
    if (item?.status !== "done" || item.output == null) {
      missingDimensions.push(dimension);
      continue;
    }
    const parsed = reviewDimensionOutputSchema.parse(item.output);
    scores[dimension] = parsed.score;
    for (const issue of parsed.issues) issues.push({ ...issue, id: `R${issues.length + 1}`, dimension });
  }
  return { scores, issues, missingDimensions };
}

const isAbstractSection = (section: string): boolean => /^\s*(?:abstract|摘要)\s*$/iu.test(section);

/** Issues on the draft abstract are handled when the abstract is regenerated, not by the revision agent. */
export function isAbstractIssue(issue: ReviewIssue): boolean {
  return isAbstractSection(issue.section);
}

/** Required body issues: the revision agent must give each a disposition before editing. */
export function revisionIssues(issues: NumberedReviewIssue[]): NumberedReviewIssue[] {
  return issues.filter((issue) => issue.obligation === "required" && !isAbstractIssue(issue));
}

const IMPACT_ORDER = { critical: 0, major: 1, minor: 2 } as const;

export function formatReviewIssues(issues: NumberedReviewIssue[]): string {
  if (issues.length === 0) return "(None.)";
  return [...issues]
    .sort((a, b) => IMPACT_ORDER[a.impact] - IMPACT_ORDER[b.impact])
    .map((issue) => {
      const sections =
        issue.affectedSections != null && issue.affectedSections.length > 0
          ? ` | sections: ${issue.affectedSections.join("; ")}`
          : "";
      const anchor = issue.paragraphAnchor != null ? ` | paragraph: ${issue.paragraphAnchor}` : "";
      const owner = issue.owner != null ? ` | owner: ${issue.owner}` : "";
      const conflict = issue.outlineLevelConflict === true ? " | OUTLINE-LEVEL CONFLICT" : "";
      return [
        `- ${issue.id} [${issue.dimension} | ${issue.obligation} | ${issue.impact} | max scope: ${issue.maxEditScope} | ${issue.validationMode}] ${issue.section}${anchor}${sections}${owner}${conflict}`,
        `  Problem: ${issue.problem}`,
        `  Suggested action: ${issue.suggestedAction}`,
      ].join("\n");
    })
    .join("\n");
}

/**
 * Validate the revision agent's dispositions: every required issue gets exactly one, and no
 * disposition names an issue the reviewer did not raise. Whether a disposition is right is the
 * agent's judgment, not code's.
 */
export function validateDispositions(
  output: Record<string, unknown>,
  required: NumberedReviewIssue[],
): RevisionDisposition[] {
  const { dispositions } = parseLlmArgs(revisionDispositionsOutputSchema, output);
  const requiredIds = new Set(required.map((issue) => issue.id));
  const unknown = dispositions.filter((d) => !requiredIds.has(d.issueId)).map((d) => d.issueId);
  if (unknown.length > 0) throw new BadRequestError(`Dispositions name unknown issue IDs: ${unknown.join(", ")}`);
  const covered = new Set(dispositions.map((d) => d.issueId));
  const missing = [...requiredIds].filter((id) => !covered.has(id));
  if (missing.length > 0)
    throw new BadRequestError(`Every required issue needs a disposition; missing ${missing.join(", ")}`);
  if (covered.size !== dispositions.length) throw new BadRequestError("Give each issue exactly one disposition");
  return dispositions;
}

/**
 * What the final abstract hears from review: only the problems found in the draft abstract, without
 * the reviewer's suggested wording, which earlier abstracts copied even after the body had changed.
 */
export function formatAbstractIssues(issues: NumberedReviewIssue[]): string {
  const abstractIssues = issues.filter((issue) => issue.obligation === "required" && isAbstractIssue(issue));
  return abstractIssues.map((issue) => `- ${issue.problem}`).join("\n");
}
