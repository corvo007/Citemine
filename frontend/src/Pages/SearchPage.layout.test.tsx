import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchPage } from "@/Pages/SearchPage";
import { initialQueryRunState, useQueryStore } from "@/Stores/QueryStore";
import type * as ApiClient from "@/Lib/Api/Client";
import { api } from "@/Lib/Api/Client";
import { reconnectQuery, streamQuery } from "@/Lib/Sse/Stream";

vi.mock("@/Lib/Sse/Stream", () => ({
  reconnectQuery: vi.fn(),
  streamQuery: vi.fn(),
}));

vi.mock("@/Lib/Api/Client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  api: {
    cancelQuery: vi.fn(),
    listLibraries: vi.fn().mockResolvedValue({ libraries: [] }),
    getQuery: vi.fn(),
    listFollowUps: vi.fn().mockResolvedValue([]),
    listFeedback: vi.fn().mockResolvedValue([]),
  },
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const evidenceItem = {
  contextId: "ctx-1",
  rank: 1,
  paperId: "w-1",
  summary: "BPA reached a tumour to blood ratio of 3.5.",
  score: 1,
  rrfScore: 1,
  rerankScore: 0.8,
  strategy: "fts",
  sourceText: "BPA reached a tumour to blood ratio of 3.5.",
  objectType: "chunk",
  pageNum: null,
  docTitle: "Boron uptake in glioma",
  docAuthors: [],
  docYear: 2020,
  docJournal: null,
  docDoi: null,
  docQuartile: null,
  sectionKind: null,
  sourceQuality: null,
  citationCount: null,
  fullTextAvailable: true,
  pdfUrl: null,
  fulltextSource: null,
  externalUrl: null,
  media: [],
};

describe("SearchPage list-only search", () => {
  beforeEach(() => {
    useQueryStore.setState(initialQueryRunState);
  });

  it("asks for evidence only when chosen, and remembers the choice", () => {
    vi.mocked(streamQuery).mockReturnValue(new Promise(() => undefined));
    renderSearchPage("/search");
    fireEvent.click(screen.getByRole("radio", { name: /本库|Local/ }));
    fireEvent.click(screen.getByRole("radio", { name: /只列证据|Evidence only/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "BPA dose" } });
    fireEvent.click(screen.getByRole("button", { name: /^(搜索|Search)$/ }));
    expect(vi.mocked(streamQuery).mock.calls[0]?.[0]).toMatchObject({ question: "BPA dose", listOnly: true });
    expect(localStorage.getItem("citemine.quickSearch.listOnly")).toBe("1");
  });

  it("sends the paper preference chosen in the composer, and remembers it", () => {
    vi.mocked(streamQuery).mockClear();
    vi.mocked(streamQuery).mockReturnValue(new Promise(() => undefined));
    renderSearchPage("/search");
    // Hybrid, the default, needs a library for new papers, and the test has none.
    fireEvent.click(screen.getByRole("radio", { name: /本库|Local/ }));
    fireEvent.click(screen.getByRole("radio", { name: /经典优先|Classics first/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "iPSC reprogramming" } });
    fireEvent.click(screen.getByRole("button", { name: /^(搜索|Search)$/ }));
    expect(vi.mocked(streamQuery).mock.calls[0]?.[0]).toMatchObject({
      question: "iPSC reprogramming",
      preference: "classic",
    });
    expect(localStorage.getItem("citemine.quickSearch.preference")).toBe("classic");
  });

  it("shows a finished list-only run's evidence as the page, without an answer step or a missing-answer notice", async () => {
    vi.mocked(api.getQuery).mockResolvedValue({
      question: "BPA uptake",
      searchMode: "local",
      status: "done",
      libraryId: null,
      libraryScope: "all",
      listOnly: true,
      preference: "balanced",
      mentions: [],
    });
    vi.mocked(reconnectQuery).mockImplementation(async (_id, _after, handlers) => {
      handlers.onEvent({ type: "status", data: { queryId: "q-list", step: "evidence" } });
      handlers.onEvent({ type: "evidence", data: evidenceItem });
      handlers.onEvent({ type: "done", data: {} });
    });
    renderSearchPage("/search/q-list");

    const column = await screen.findByTestId("search-answer-column");
    const panel = await waitFor(() => within(column).getByTestId("search-evidence-panel"));
    expect(within(panel).getByRole("button", { name: /重新搜索|Search again/ })).toBeInTheDocument();
    expect(screen.queryByText(/没有生成回答|No answer was generated/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^(回答|Answer)$/)).not.toBeInTheDocument();
    expect(screen.getByText(/^(相关性|Relevance)$/)).toBeInTheDocument();
  });
});

describe("SearchPage responsive layout", () => {
  beforeEach(() => {
    useQueryStore.setState(initialQueryRunState);
  });

  it("uses a full-width responsive workspace", () => {
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: vi.fn() }} />}>
            <Route path="/search" element={<SearchPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    // On a phone the evidence row sizes itself: under half the screen, or only its header when folded.
    expect(screen.getByTestId("search-workspace")).toHaveClass("grid-rows-[minmax(0,1fr)_auto]");
    expect(screen.getByTestId("search-evidence-panel")).toHaveClass("max-md:h-[45dvh]");
    expect(screen.getByTestId("search-workspace")).toHaveClass("lg:grid-cols-[minmax(0,1fr)_clamp(320px,34%,34rem)]");
    expect(screen.getByTestId("search-workspace")).toHaveClass("lg:grid-rows-1");
    expect(screen.getByTestId("search-answer-column")).not.toHaveClass("max-w-3xl");
    expect(screen.getByTestId("search-evidence-panel").className).not.toContain("max-w-");
    expect(screen.getByTestId("search-evidence-panel")).not.toHaveClass("min-h-[360px]");
  });

  it("opens the base search route as a fresh draft instead of showing the previous replay", async () => {
    useQueryStore.setState({
      queryId: "q-stale",
      statusStep: "answering",
      statusDetail: "stale status",
      evidence: [
        {
          contextId: "ctx-stale",
          rank: 1,
          paperId: null,
          summary: "stale evidence",
          score: 1,
          rrfScore: 1,
          rerankScore: null,
          strategy: "local",
          sourceText: "stale evidence",
          objectType: "chunk",
          pageNum: null,
          docTitle: "Stale Paper",
          docAuthors: [],
          docYear: null,
          docJournal: null,
          docDoi: null,
          docQuartile: null,
          sectionKind: null,
          sourceQuality: null,
          citationCount: null,
          fullTextAvailable: false,
          pdfUrl: null,
          fulltextSource: null,
          externalUrl: null,
          media: [],
        },
      ],
      answer: "stale answer should disappear",
      done: true,
      error: null,
    });

    renderSearchPage("/search");

    await waitFor(() => {
      expect(useQueryStore.getState().statusStep).toBe("idle");
    });
    expect(screen.queryByText("stale answer should disappear")).not.toBeInTheDocument();
    expect(screen.getByText("输入研究问题开始检索")).toBeInTheDocument();
  });
});

function renderSearchPage(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Outlet context={{ setDrawer: vi.fn() }} />}>
          <Route path="/search/:id?" element={<SearchPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}
