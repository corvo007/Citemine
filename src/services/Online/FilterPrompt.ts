import type { QueryPlan } from "@/Types/Query";

// Structure: instructions (role + task) → output schema (example + field docs)
export const FILTER_SYSTEM_PROMPT = `You are a research relevance judge.

## Task

Given a research question and a list of academic papers, select the most relevant papers that would best help answer the question. Consider title, abstract content, and topical alignment.

## Output Schema

Respond with ONLY a JSON object. Example:

{ "selectedIndices": [3, 1, 7, 5] }

Field description:
- selectedIndices: 1-based paper indices ordered by relevance (most relevant first). Select up to the number requested in the user message.`;

/** Build user message: query context (data) → papers (data) → selection instruction */
export function buildFilterUserMessage(plan: QueryPlan, paperList: string, selectCount: number): string {
  const keyphrases = plan.keyphrases.length > 0 ? `\nKey topics: ${plan.keyphrases.join(", ")}` : "";

  return (
    `## Research Question\n\n${plan.cleanedQuestion}${keyphrases}\n\n` +
    `## Papers\n\n${paperList}\n\n` +
    `## Selection\n\nSelect the ${selectCount} most relevant papers from the list above.`
  );
}
