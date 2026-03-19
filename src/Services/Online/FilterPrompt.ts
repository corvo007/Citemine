import type { QueryPlan } from "@/Types/Query";

export const FILTER_SYSTEM_PROMPT = `You are a research relevance judge.

## Task

Given a research question and a list of academic papers, select the most relevant papers for answering the question. Consider title, abstract content, methodological alignment, and topical relevance.

## Output Schema

Respond with ONLY a JSON object:

\`\`\`json
{ "selectedIndices": [3, 1, 7, 5] }
\`\`\`

- selectedIndices: 1-based paper indices, ordered by relevance (most relevant first)
- Select up to the number requested in the user message
- If fewer papers are relevant than requested, return only the relevant ones
- Do NOT include papers that are clearly off-topic`;

/** Build user message: query context → papers → selection instruction */
export function buildFilterUserMessage(plan: QueryPlan, paperList: string, selectCount: number): string {
  const keyphrases = plan.keyphrases.length > 0 ? `\nKey topics: ${plan.keyphrases.join(", ")}` : "";

  return (
    `## Research Question\n\n${plan.cleanedQuestion}${keyphrases}\n\n` +
    `## Papers\n\n${paperList}\n\n` +
    `## Selection\n\nSelect the ${selectCount} most relevant papers. Return ONLY the JSON object.`
  );
}
