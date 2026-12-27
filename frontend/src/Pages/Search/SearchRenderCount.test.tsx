import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiClient from "@/Lib/Api/Client";
import type * as SelectionMod from "@/Features/Papers/Selection";
import type * as SearchRunHeaderMod from "@/Pages/Search/RunHeader";
import type * as ReactMarkdownMod from "react-markdown";
import { Markdown } from "@/Components/Markdown";
import { SearchPage } from "@/Pages/SearchPage";
import { initialQueryRunState, useQueryStore } from "@/Stores/QueryStore";

let searchHeaderRenders = 0;
let evidencePanelRenders = 0;
const capturedMarkdownProps: Array<{
  remarkPlugins: unknown;
  rehypePlugins: unknown;
  components: unknown;
}> = [];

vi.mock("@/Lib/Sse/Stream", () => ({
  reconnectQuery: vi.fn(() => new Promise(() => undefined)),
  streamQuery: vi.fn(),
}));

vi.mock("@/Lib/Api/Client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  api: {
    cancelQuery: vi.fn(),
    listLibraries: vi.fn().mockResolvedValue({ libraries: [] }),
    getQuery: vi.fn().mockResolvedValue({
      question: "How does BNCT work?",
      searchMode: "local",
      status: "running",
      libraryId: null,
      libraryScope: "all",
      listOnly: false,
      preference: "balanced",
      mentions: [],
    }),
    listFollowUps: vi.fn().mockResolvedValue([]),
    listFeedback: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("@/Pages/Search/RunHeader", async (importOriginal) => {
  const actual = await importOriginal<typeof SearchRunHeaderMod>();
  return {
    ...actual,
    SearchRunHeader: (props: Parameters<typeof actual.SearchRunHeader>[0]) => {
      searchHeaderRenders += 1;
      return actual.SearchRunHeader(props);
    },
  };
});

vi.mock("@/Features/Papers/Selection", async (importOriginal) => {
  const actual = await importOriginal<typeof SelectionMod>();
  return {
    ...actual,
    usePaperSelection: (scope: string) => {
      evidencePanelRenders += 1;
      return actual.usePaperSelection(scope);
    },
  };
});

vi.mock("react-markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactMarkdownMod>();
  const ActualDefault = actual.default;
  return {
    ...actual,
    default: (props: Parameters<typeof ActualDefault>[0]) => {
      capturedMarkdownProps.push({
        remarkPlugins: props.remarkPlugins,
        rehypePlugins: props.rehypePlugins,
        components: props.components,
      });
      return ActualDefault(props);
    },
  };
});

const sampleEvidence = {
  contextId: "ctx-1",
  rank: 1,
  paperId: "w-1",
  summary: "BPA selectively accumulates in tumor cells.",
  score: 1,
  rrfScore: 1,
  rerankScore: 0.9,
  strategy: "fts",
  sourceText: "BPA selectively accumulates in tumor cells.",
  objectType: "chunk",
  pageNum: null,
  docTitle: "BNCT overview",
  docAuthors: [],
  docYear: 2024,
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

beforeEach(() => {
  useQueryStore.setState(initialQueryRunState);
  searchHeaderRenders = 0;
  evidencePanelRenders = 0;
  capturedMarkdownProps.length = 0;
});

afterEach(() => {
  cleanup();
});

describe("FE2-02: Markdown plugin stability and SearchPage streaming render isolation", () => {
  it("keeps remarkPlugins, rehypePlugins, and components references stable across streaming content updates", () => {
    const { rerender } = render(<Markdown content="Initial text" />);
    rerender(<Markdown content="Initial text with more tokens" />);
    rerender(<Markdown content="Initial text with more tokens and final sentence." />);

    expect(capturedMarkdownProps).toHaveLength(3);
    const [first, ...rest] = capturedMarkdownProps;
    expect(first).toBeDefined();
    for (const entry of rest) {
      expect(entry.remarkPlugins).toBe(first?.remarkPlugins);
      expect(entry.rehypePlugins).toBe(first?.rehypePlugins);
      expect(entry.components).toBe(first?.components);
    }
  });

  it("does not re-render SearchPage or EvidencePanel while answer_delta streams", async () => {
    render(
      <MemoryRouter initialEntries={["/search/q-stream"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: vi.fn() }} />}>
            <Route path="/search/:id" element={<SearchPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    // Wait for initial mount and seed evidence + first non-empty answer chunk.
    await act(async () => {
      useQueryStore.getState().applyEvent({ type: "status", data: { queryId: "q-stream", step: "answering" } });
      useQueryStore.getState().applyEvent({ type: "evidence", data: sampleEvidence });
      useQueryStore.getState().applyEvent({ type: "answer_delta", data: { text: "Boron" } });
    });

    expect(screen.getByText(/Boron/)).toBeInTheDocument();

    const headerBefore = searchHeaderRenders;
    const panelBefore = evidencePanelRenders;

    act(() => {
      for (let i = 0; i < 8; i += 1) {
        useQueryStore.getState().applyEvent({
          type: "answer_delta",
          data: { text: ` token-${i}` },
        });
      }
    });

    expect(screen.getByText(/token-7/)).toBeInTheDocument();
    expect(searchHeaderRenders).toBe(headerBefore);
    expect(evidencePanelRenders).toBe(panelBefore);
  });
});
