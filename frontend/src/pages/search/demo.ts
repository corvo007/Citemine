import { MOCK_ANSWER_PARTS, MOCK_EVIDENCE } from "@/mock/data";
import type { EvidenceEvent } from "@/stores/queryStore";
import type { SearchMode } from "@/types/api";

type QuickSearchMode = Exclude<SearchMode, "deep_research">;

export function runDemoSearch(
  question: string,
  mode: QuickSearchMode,
  handleEvent: (event: { type: string; data: unknown }) => void,
  timers: Array<ReturnType<typeof setTimeout>>,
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
    handleEvent({ type: "status", data: { queryId, step: "answering", detail: "Generating answer" } });
  });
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
    sourceQuality: item.sourceQuality,
    citationCount: item.citationCount,
    fullTextAvailable: item.fullTextAvailable,
    pdfUrl: item.fullTextAvailable ? `/api/papers/demo-${item.rank}/pdf` : null,
    fulltextSource: item.fullTextAvailable ? "demo_pdf" : "abstract_only",
    externalUrl: null,
    media: [],
  };
}

export function buildEvidenceInspector(item: EvidenceEvent): string {
  const lines = [
    item.docTitle ?? "Untitled",
    `${item.docAuthors?.join(", ") ?? "Unknown authors"}${item.docYear != null ? ` (${item.docYear})` : ""}`,
    item.docJournal ?? "Journal unknown",
    item.docDoi != null ? `DOI: ${item.docDoi}` : null,
    item.pdfUrl != null ? `PDF: ${item.pdfUrl}` : null,
    item.externalUrl != null ? `External: ${item.externalUrl}` : null,
    item.fulltextSource != null ? `Fulltext source: ${item.fulltextSource}` : null,
    "",
    item.sourceText ?? item.summary,
  ];
  return lines.filter((line): line is string => line != null).join("\n");
}

export function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

export function isAbortLike(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === "AbortError";
}

export function readError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function formatScore(score: number | null | undefined): string {
  return score == null ? "n/a" : score.toFixed(2);
}
