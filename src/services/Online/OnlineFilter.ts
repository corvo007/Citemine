import { jsonrepair } from "jsonrepair";
import { chatComplete } from "@/Providers/LLM";
import { FILTER_SYSTEM_PROMPT, buildFilterUserMessage } from "@/Services/Online/FilterPrompt";
import type { NormalizedPaper } from "@/Services/Online/SearchDispatch";
import type { QueryPlan } from "@/Types/Query";
import type { LlmProvider } from "@/Types/Settings";

const LLM_SELECT_COUNT = 10;

/** LLM-based relevance ranking with keyword fallback */
export async function llmFilterPapers(
  papers: NormalizedPaper[],
  plan: QueryPlan,
  llmConfig: LlmProvider,
): Promise<NormalizedPaper[]> {
  const selectCount = Math.min(LLM_SELECT_COUNT, papers.length);

  const paperList = papers
    .map((p, i) => {
      const abstract =
        p.abstract !== null ? p.abstract.slice(0, 300) + (p.abstract.length > 300 ? "..." : "") : "No abstract";
      return `${i + 1}. ${p.title}\n   ${abstract}`;
    })
    .join("\n");

  const userMessage = buildFilterUserMessage(plan, paperList, selectCount);

  const response = await chatComplete(FILTER_SYSTEM_PROMPT, userMessage, llmConfig);

  const indices = parseIndices(response);
  if (indices === null) {
    console.warn(`[OnlineSearch] LLM filter unparseable, using keyword fallback`);
    return rankByKeywords(papers, plan);
  }

  const selected: NormalizedPaper[] = [];
  const selectedSet = new Set<number>();

  for (const idx of indices) {
    const paper = papers[idx - 1];
    if (paper !== undefined && !selectedSet.has(idx)) {
      selected.push(paper);
      selectedSet.add(idx);
    }
  }

  for (let i = 0; i < papers.length; i++) {
    if (!selectedSet.has(i + 1)) selected.push(papers[i]!);
  }
  return selected;
}

/** Parse LLM response — accepts both `{ selectedIndices: [...] }` and bare `[...]` */
function parseIndices(response: string): number[] | null {
  try {
    const parsed = JSON.parse(jsonrepair(response)) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((n): n is number => typeof n === "number");
    if (typeof parsed === "object" && parsed !== null && "selectedIndices" in parsed) {
      const arr = (parsed as { selectedIndices: unknown }).selectedIndices;
      if (Array.isArray(arr)) return arr.filter((n): n is number => typeof n === "number");
    }
    return null;
  } catch {
    return null;
  }
}

/** Keyword-based fallback when LLM response is unparseable */
function rankByKeywords(papers: NormalizedPaper[], plan: QueryPlan): NormalizedPaper[] {
  const queryTerms = [plan.cleanedQuestion, ...plan.rewrites, ...plan.keyphrases, ...plan.keywords]
    .flatMap((phrase) => phrase.toLowerCase().split(/\s+/))
    .filter((w) => w.length > 3);

  const scored = papers.map((paper) => {
    const text = `${paper.title} ${paper.abstract ?? ""}`.toLowerCase();
    let score = 0;
    for (const term of queryTerms) {
      if (text.includes(term)) score += 1;
    }
    if (paper.pdfUrl !== null) score += 0.5;
    return { paper, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.paper);
}
