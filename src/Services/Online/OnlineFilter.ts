import type { NormalizedPaper } from "@/Services/Online/SearchDispatch";
import type { QueryPlan } from "@/Types/Query";

/** Keyword-based scoring — used for metadata fallback ranking */
export function scoreByKeywords(paper: NormalizedPaper, plan: QueryPlan): number {
  const queryTerms = [plan.cleanedQuestion, ...plan.rewrites, ...plan.keyphrases, ...plan.keywords]
    .flatMap((phrase) => phrase.toLowerCase().split(/\s+/))
    .filter((w) => w.length > 3);

  const text = `${paper.title} ${paper.abstract ?? ""}`.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    if (text.includes(term)) score += 1;
  }
  return score;
}
