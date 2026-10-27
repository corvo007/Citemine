import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, expect, it, vi } from "vitest";
import type { EvidenceEvent } from "@/stores/queryStore";
import { EvidencePanel } from "./evidence-panel";

afterEach(cleanup);

function evidence(count: number): EvidenceEvent[] {
  return Array.from({ length: count }, (_, i) => ({
    contextId: `ctx-${i}`,
    rank: i + 1,
    paperId: null,
    summary: `Summary ${i}`,
    score: 1,
    rrfScore: 1,
    rerankScore: null,
    strategy: "local",
    sourceText: `Complete source ${i}`,
    objectType: "chunk",
    pageNum: null,
    docTitle: `Paper ${i}`,
    docAuthors: [],
    docYear: null,
    docJournal: null,
    docDoi: null,
    sourceQuality: null,
    citationCount: null,
    fullTextAvailable: i % 2 === 0,
    pdfUrl: null,
    fulltextSource: null,
    externalUrl: null,
    media: [],
  }));
}

it("windows a long evidence list and keeps filtering and the follow-up boundary", async () => {
  const items = evidence(250);
  const props = {
    evidence: items,
    followUpFromRank: 2,
    filter: "all" as const,
    onFilterChange: vi.fn(),
    running: false,
    highlighted: () => false,
    onOpen: vi.fn(),
  };
  const view = (filter: "all" | "fulltext") => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 200 }}>
      <EvidencePanel {...props} filter={filter} />
    </VirtuosoMockContext.Provider>
  );
  const page = render(view("all"));
  await screen.findByText("Paper 0");
  expect(page.container.querySelectorAll("article").length).toBeLessThan(items.length);
  expect(screen.queryByText("Paper 249")).not.toBeInTheDocument();
  expect(screen.getByText("追问找到的证据")).toBeInTheDocument();
  page.rerender(view("fulltext"));
  await waitFor(() => expect(screen.queryByText("Paper 1")).not.toBeInTheDocument());
  expect(screen.getByText("Paper 0")).toBeInTheDocument();
  expect(screen.getByText("Paper 2")).toBeInTheDocument();
});
