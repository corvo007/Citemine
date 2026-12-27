import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import { setLanguage } from "@/Lib/I18n";
import { useLibraryStore } from "@/Stores/LibraryStore";
import type { PaperChunk, PaperMetadata, PaperReadResponse, PaperRelationResponse } from "@/Lib/Api/Types";
import { PapersPage } from "./PapersPage";

const paper = (id: string, extra: Partial<PaperMetadata> = {}): PaperMetadata => ({
  paperId: id,
  title: `Paper ${id}`,
  authors: [],
  journal: "J",
  year: 2026,
  doi: null,
  impactFactor: null,
  quartile: null,
  citationCount: null,
  abstract: null,
  fullTextAvailable: true,
  fulltextSource: "pdf_ocr",
  hasLocalPdf: false,
  isRetracted: false,
  paperType: null,
  volume: null,
  issue: null,
  pages: null,
  libraryIds: ["lib"],
  addedAt: "2026-12-01 00:00:00",
  ...extra,
});

const chunk = (paperId: string): PaperChunk => ({
  objectId: `${paperId}-0`,
  paperId,
  chunkIndex: 0,
  section: null,
  content: `Passage of ${paperId}`,
  objectType: "text",
  paperTitle: `Paper ${paperId}`,
  authors: [],
  journal: "J",
  year: 2026,
  doi: null,
});

const related = (title: string): PaperRelationResponse => ({
  papers: [
    {
      candidateId: `cand-${title}`,
      inCorpus: null,
      doi: null,
      s2Id: null,
      title,
      authors: [],
      year: 2026,
      journal: "J",
      citationCount: null,
      isOpenAccess: false,
      abstract: null,
    },
  ],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const A = paper("a");
const B = paper("b");

function mockShell() {
  vi.spyOn(api, "listLibraries").mockResolvedValue({ libraries: [] });
  vi.spyOn(api, "listPapers").mockResolvedValue({ papers: [A, B], total: 2, limit: 100, offset: 0 });
  vi.spyOn(api, "getPaperStats").mockResolvedValue({
    overview: {
      totalPapers: 2,
      fullText: 2,
      abstractOnly: 0,
      byJournalTier: {},
      byYear: {},
      topJournals: [],
      recentSearchQueries: [],
    },
    sources: [],
  });
  vi.spyOn(api, "zoteroStatus").mockResolvedValue({
    available: false,
    error: null,
    bridgeAvailable: false,
    bridgeError: null,
  });
}

async function renderPage() {
  render(
    <MemoryRouter>
      <VirtuosoMockContext.Provider value={{ viewportHeight: 1000, itemHeight: 60 }}>
        <PapersPage />
      </VirtuosoMockContext.Provider>
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: /Paper a/ });
}

const openRow = (id: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`Paper ${id}`) }));
const detailTitle = () => screen.getByRole("heading", { level: 2 }).textContent;

beforeEach(async () => {
  await setLanguage("zh");
  useLibraryStore.setState({ libraries: [] });
  mockShell();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps the paper that was opened last when an earlier paper's metadata answers late", async () => {
  const late = deferred<PaperMetadata>();
  vi.spyOn(api, "readPaper").mockResolvedValue({ chunks: [] } as PaperReadResponse);
  vi.spyOn(api, "getPaper").mockImplementation((id) =>
    id === "a" ? late.promise : Promise.resolve(paper("b", { title: "Paper b (full record)" })),
  );
  await renderPage();

  openRow("a");
  openRow("b");
  await waitFor(() => expect(detailTitle()).toBe("Paper b (full record)"));
  late.resolve(paper("a", { title: "Paper a (full record)" }));
  await Promise.resolve();
  await new Promise((done) => setTimeout(done, 20));
  expect(detailTitle()).toBe("Paper b (full record)");
});

it("does not show an earlier paper's passages under the paper opened after it", async () => {
  const late = deferred<PaperReadResponse>();
  vi.spyOn(api, "getPaper").mockImplementation((id) => Promise.resolve(paper(id)));
  vi.spyOn(api, "readPaper").mockImplementation((body) =>
    body.paperId === "a" ? late.promise : Promise.resolve({ chunks: [chunk("b")] }),
  );
  await renderPage();

  openRow("a");
  openRow("b");
  expect(await screen.findByText("Passage of b")).toBeInTheDocument();
  late.resolve({ chunks: [chunk("a")] });
  await new Promise((done) => setTimeout(done, 20));
  expect(screen.getByText("Passage of b")).toBeInTheDocument();
  expect(screen.queryByText("Passage of a")).not.toBeInTheDocument();
});

it("looks a paper's references up for that paper, not from the paper opened before it", async () => {
  const late = deferred<PaperRelationResponse>();
  vi.spyOn(api, "getPaper").mockImplementation((id) => Promise.resolve(paper(id)));
  vi.spyOn(api, "readPaper").mockResolvedValue({ chunks: [] } as PaperReadResponse);
  const references = vi
    .spyOn(api, "getPaperReferences")
    .mockImplementation((id) => (id === "a" ? late.promise : Promise.resolve(related("Cited by b"))));
  await renderPage();

  openRow("a");
  fireEvent.click(await screen.findByRole("button", { name: "参考文献" }));
  await waitFor(() => expect(references.mock.calls.map((call) => call[0])).toEqual(["a"]));
  openRow("b");
  late.resolve(related("Cited by a"));
  await new Promise((done) => setTimeout(done, 20));

  fireEvent.click(await screen.findByRole("button", { name: "参考文献" }));
  expect(await screen.findByText("Cited by b")).toBeInTheDocument();
  expect(screen.queryByText("Cited by a")).not.toBeInTheDocument();
  expect(references.mock.calls.map((call) => call[0])).toEqual(["a", "b"]);
});

it("keeps one paper's related lists apart per tab and does not refetch a tab already loaded", async () => {
  vi.spyOn(api, "getPaper").mockImplementation((id) => Promise.resolve(paper(id)));
  vi.spyOn(api, "readPaper").mockResolvedValue({ chunks: [] } as PaperReadResponse);
  const references = vi.spyOn(api, "getPaperReferences").mockResolvedValue(related("Ref of a"));
  const similar = vi.spyOn(api, "getSimilarPapers").mockResolvedValue(related("Like a"));
  await renderPage();

  openRow("a");
  fireEvent.click(await screen.findByRole("button", { name: "参考文献" }));
  expect(await screen.findByText("Ref of a")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "相似" }));
  expect(await screen.findByText("Like a")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "参考文献" }));
  expect(await screen.findByText("Ref of a")).toBeInTheDocument();
  expect(references).toHaveBeenCalledTimes(1);
  expect(similar).toHaveBeenCalledTimes(1);
});
