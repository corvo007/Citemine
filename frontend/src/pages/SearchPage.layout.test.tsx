import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchPage } from "@/pages/SearchPage";
import { initialQueryRunState, useQueryStore } from "@/stores/queryStore";
import type * as ApiClient from "@/lib/api/client";

vi.mock("@/lib/demo", () => ({
  isDemoMode: () => false,
}));

vi.mock("@/lib/sse/stream", () => ({
  reconnectQuery: vi.fn(),
  streamQuery: vi.fn(),
}));

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  api: {
    cancelQuery: vi.fn(),
    listLibraries: vi.fn().mockResolvedValue({ libraries: [], currentLibrary: "default" }),
    switchLibrary: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
});

describe("SearchPage responsive layout", () => {
  beforeEach(() => {
    useQueryStore.setState(initialQueryRunState);
  });

  it("uses a full-width responsive workspace instead of a fixed-width demo layout", () => {
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: vi.fn() }} />}>
            <Route path="/search" element={<SearchPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId("search-workspace")).toHaveClass("grid-rows-[minmax(0,1fr)_minmax(320px,1fr)]");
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
          <Route path="/search" element={<SearchPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}
