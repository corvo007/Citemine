import { MOCK_ANSWER_PARTS, MOCK_EVIDENCE } from "@/Mock/Data";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import type { SearchMode } from "@/Lib/Api/Types";

type QuickSearchMode = Exclude<SearchMode, "deep_research">;

export function runDemoSearch(
  question: string,
  mode: QuickSearchMode,
  handleEvent: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
  listOnly: boolean,
) {
  const schedule = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
  const queryId = `demo-${Date.now()}`;
  const status = (step: string, detail: string, ms: number) =>
    schedule(ms, () => handleEvent({ type: "status", data: { queryId, step, detail } }));
  status("init", `Demo query: ${question}`, 20);
  status("planning", "Analyzing question", 250);
  status(mode === "local" ? "retrieval" : "online_search", mode === "local" ? "Searching local library" : "Searching online databases", 700);
  status("reranking", "Reranking candidates", 1200);
  schedule(1600, () => {
    for (const item of MOCK_EVIDENCE) {
      handleEvent({ type: "evidence", data: toDemoEvidence(item) });
    }
    if (listOnly) handleEvent({ type: "done", data: {} });
    else handleEvent({ type: "status", data: { queryId, step: "answering", detail: "Generating answer" } });
  });
  if (listOnly) return;
  let offset = 1800;
  for (const part of MOCK_ANSWER_PARTS) {
    schedule(offset, () => handleEvent({ type: "answer_delta", data: { text: part } }));
    offset += 35;
  }
  schedule(offset + 60, () => handleEvent({ type: "answer", data: { text: MOCK_ANSWER_PARTS.join("") } }));
  schedule(offset + 90, () => handleEvent({ type: "done", data: {} }));
}

export function toDemoEvidence(item: (typeof MOCK_EVIDENCE)[number]): EvidenceEvent {
  return {
    contextId: item.contextId,
    rank: item.rank,
    paperId: null,
    summary: item.summary,
    score: item.score,
    rrfScore: item.score,
    rerankScore: item.rerankScore,
    strategy: "demo",
    sourceText: item.summary,
    objectType: item.objectType,
    pageNum: item.pageNum,
    docTitle: item.docTitle,
    docAuthors: item.docAuthors,
    docYear: item.docYear,
    docJournal: item.docJournal,
    docDoi: null,
    docQuartile: `Q${item.sourceQuality}`,
    sourceQuality: item.sourceQuality,
    citationCount: item.citationCount,
    fullTextAvailable: item.fullTextAvailable,
    pdfUrl: item.fullTextAvailable ? `/api/papers/demo-${item.rank}/pdf` : null,
    fulltextSource: item.fullTextAvailable ? "demo_pdf" : "abstract_only",
    externalUrl: null,
    media: [],
  };
}


export function formatScore(score: number | null | undefined): string {
  return score == null ? "n/a" : score.toFixed(2);
}
