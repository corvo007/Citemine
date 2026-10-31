import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, expect, it, vi } from "vitest";
import { citedRecord } from "@/lib/references";
import type { EvidenceEvent } from "@/stores/queryStore";
import { trialRecord } from "@/test/records";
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

it("shows a record a follow-up found on its trial card, under the follow-up heading, and opens it", async () => {
  const record = citedRecord(trialRecord(3));
  if (record == null) throw new Error("unreadable record");
  const onOpen = vi.fn();
  const view = (filter: "all" | "fulltext") => (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 1200, itemHeight: 200 }}>
      <EvidencePanel
        evidence={[...evidence(2), record]}
        followUpFromRank={2}
        filter={filter}
        onFilterChange={vi.fn()}
        running={false}
        highlighted={() => false}
        onOpen={onOpen}
      />
    </VirtuosoMockContext.Provider>
  );
  const page = render(view("all"));
  const title = await screen.findByText("Randomized trial of ExampleDrug");
  expect(screen.getByText("追问找到的证据")).toBeInTheDocument();
  const row = page.container.querySelector("#evidence-nct-NCT01234567");
  if (!(row instanceof HTMLElement)) throw new Error("record row missing");
  expect(row).toContainElement(title);
  expect(within(row).getByText("NCT01234567")).toBeInTheDocument();
  expect(title).toHaveAttribute("data-find-key", "nct-NCT01234567/title");
  fireEvent.click(within(row).getByRole("button", { name: /查看原文/u }));
  expect(onOpen).toHaveBeenCalledWith(record);
  // The filters sort paper passages; a record shows under "all" only.
  page.rerender(view("fulltext"));
  await waitFor(() => expect(screen.queryByText("Randomized trial of ExampleDrug")).not.toBeInTheDocument());
});
